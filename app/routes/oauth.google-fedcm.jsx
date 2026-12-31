/**
 * Lightweight Google Identity Services (One Tap / FedCM) bridge hosted on the
 * fixed Omafit Railway origin (`https://omafit-production.up.railway.app`).
 *
 * Shopify's storefront widget runs inside a `srcdoc` iframe inheriting each
 * merchant store's domain, which cannot be pre-registered in Google Cloud's
 * Authorized JavaScript origins. Embedding this page with
 * `allow="identity-credentials-get"` lets Chrome run FedCM inline on Omafit's
 * authorized origin and return the ID token via postMessage + requestId.
 */
export const loader = async () => {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Google Sign-In Bridge · Omafit</title>
  <script src="https://accounts.google.com/gsi/client" async defer></script>
</head>
<body style="margin:0;padding:0;background:transparent;overflow:hidden;">
  <script>
    (function () {
      var GSI_WAIT_MS = 4500;
      var PROMPT_TIMEOUT_MS = 10000;

      function getGsiApi() {
        var g = window.google;
        var api = g && g.accounts && g.accounts.id;
        return api && typeof api.initialize === 'function' && typeof api.prompt === 'function' ? api : null;
      }

      function waitForGsi(timeoutMs, cb) {
        var existing = getGsiApi();
        if (existing) {
          cb(existing);
          return;
        }
        var started = Date.now();
        var timer = window.setInterval(function () {
          var api = getGsiApi();
          if (api) {
            window.clearInterval(timer);
            cb(api);
            return;
          }
          if (Date.now() - started >= timeoutMs) {
            window.clearInterval(timer);
            cb(null);
          }
        }, 50);
      }

      function resolveTargetOrigin(origin) {
        return typeof origin === 'string' && /^https:\\/\\//i.test(origin) ? origin : '';
      }

      function verifyParentOrigin(shopDomain, origin, nonce, signature) {
        var params = new URLSearchParams();
        params.set('shop_domain', shopDomain || '');
        params.set('origin', origin || '');
        params.set('nonce', nonce || '');
        if (signature) params.set('signature', signature);
        return fetch('/oauth/shopper-opener-verify?' + params.toString(), {
          method: 'GET',
          credentials: 'omit',
          cache: 'no-store',
        }).then(function (res) { return res.status === 204; }).catch(function () { return false; });
      }

      function postResult(targetWindow, targetOrigin, payload) {
        try {
          targetWindow.postMessage(payload, targetOrigin);
        } catch (_) {
          // Ignore if parent closed
        }
      }

      window.addEventListener('message', function (event) {
        var data = event.data;
        if (!data || data.type !== 'omafit-google-fedcm-start') return;

        var requestId = typeof data.requestId === 'string' ? data.requestId.trim() : '';
        var clientId = typeof data.clientId === 'string' ? data.clientId.trim() : '';
        var hashedNonce = typeof data.hashedNonce === 'string' ? data.hashedNonce.trim() : '';
        var shopDomain = typeof data.shopDomain === 'string' ? data.shopDomain.trim() : '';
        var openerNonce = typeof data.openerNonce === 'string' ? data.openerNonce.trim() : '';
        var openerSignature = typeof data.openerSignature === 'string' ? data.openerSignature.trim() : '';
        if (!requestId || requestId.length > 128) return;
        if (!shopDomain || openerNonce.length < 16) return;

        var targetWindow = event.source || window.parent;
        var targetOrigin = resolveTargetOrigin(event.origin);
        if (!targetWindow || targetWindow === window || !targetOrigin) return;

        if (!clientId || !/\\.apps\\.googleusercontent\\.com$/i.test(clientId)) {
          postResult(targetWindow, targetOrigin, {
            type: 'omafit-google-fedcm-result',
            requestId: requestId,
            status: 'fallback',
            reason: 'invalid_client_id',
          });
          return;
        }

        var settled = false;
        var fallbackTimer = null;

        function finish(payload) {
          if (settled) return;
          settled = true;
          if (fallbackTimer !== null) {
            window.clearTimeout(fallbackTimer);
            fallbackTimer = null;
          }
          postResult(targetWindow, targetOrigin, payload);
        }

        verifyParentOrigin(shopDomain, targetOrigin, openerNonce, openerSignature).then(function (allowed) {
        if (!allowed) {
          finish({
            type: 'omafit-google-fedcm-result',
            requestId: requestId,
            status: 'fallback',
            reason: 'origin_rejected',
          });
          return;
        }

        waitForGsi(GSI_WAIT_MS, function (api) {
          if (!api) {
            finish({
              type: 'omafit-google-fedcm-result',
              requestId: requestId,
              status: 'fallback',
              reason: 'gsi_unavailable',
            });
            return;
          }

          fallbackTimer = window.setTimeout(function () {
            finish({
              type: 'omafit-google-fedcm-result',
              requestId: requestId,
              status: 'fallback',
              reason: 'prompt_timeout',
            });
          }, PROMPT_TIMEOUT_MS);

          try {
            var initConfig = {
              client_id: clientId,
              auto_select: false,
              cancel_on_tap_outside: true,
              use_fedcm_for_prompt: true,
              callback: function (response) {
                var credential = response && typeof response.credential === 'string'
                  ? response.credential.trim()
                  : '';
                if (!credential) {
                  finish({
                    type: 'omafit-google-fedcm-result',
                    requestId: requestId,
                    status: 'fallback',
                    reason: 'missing_credential',
                  });
                  return;
                }
                finish({
                  type: 'omafit-google-fedcm-result',
                  requestId: requestId,
                  status: 'credential',
                  credential: credential,
                });
              },
            };
            if (hashedNonce) initConfig.nonce = hashedNonce;

            api.initialize(initConfig);
            api.prompt(function (notification) {
              if (settled) return;
              var displayed =
                notification &&
                typeof notification.isDisplayed === "function" &&
                notification.isDisplayed();
              if (displayed) {
                if (fallbackTimer !== null) {
                  window.clearTimeout(fallbackTimer);
                  fallbackTimer = null;
                }
                postResult(targetWindow, targetOrigin, {
                  type: "omafit-google-fedcm-displayed",
                  requestId: requestId,
                });
              }
              var notDisplayed =
                notification &&
                typeof notification.isNotDisplayed === 'function' &&
                notification.isNotDisplayed();
              var skipped =
                notification &&
                typeof notification.isSkippedMoment === 'function' &&
                notification.isSkippedMoment();
              if (notDisplayed || skipped) {
                finish({
                  type: 'omafit-google-fedcm-result',
                  requestId: requestId,
                  status: 'fallback',
                  reason: notDisplayed ? 'not_displayed' : 'skipped',
                });
                return;
              }
              var dismissed =
                notification &&
                typeof notification.isDismissedMoment === 'function' &&
                notification.isDismissedMoment();
              if (dismissed) {
                var reason =
                  typeof notification.getDismissedReason === 'function'
                    ? String(notification.getDismissedReason() || '')
                    : '';
                if (reason !== 'credential_returned') {
                  finish({
                    type: 'omafit-google-fedcm-result',
                    requestId: requestId,
                    status: 'cancelled',
                    reason: reason || 'dismissed',
                  });
                }
              }
            });
          } catch (_) {
            finish({
              type: 'omafit-google-fedcm-result',
              requestId: requestId,
              status: 'fallback',
              reason: 'exception',
            });
          }
        });
        });
      });

      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: 'omafit-google-fedcm-ready' }, '*');
        }
      } catch (_) {
        // Ignore
      }
    })();
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline' https://accounts.google.com/gsi/client; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; style-src 'unsafe-inline' https://accounts.google.com/gsi/style; frame-ancestors *",
    },
  });
};
