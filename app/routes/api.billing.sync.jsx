export { headers } from "../security-headers.js";
/**
 * GET /api/billing/sync
 * Sincroniza o plano da Shopify com o Supabase e retorna o plano atual.
 * O cliente chama antes de carregar dados do Supabase para garantir que vê o plano correto.
 */
import { authenticate } from "../shopify.server";
import {
  syncBillingFromShopify,
  writeBillingToSupabase,
  resolvePlanFromSubscription,
  extractRecurringAmountFromSubscription,
  extractRecurringIntervalFromSubscription,
  extractPlanHandleFromSubscription,
  PLAN_IMAGES,
  PLAN_PRICE_EXTRA,
  describeShopifyGraphqlError,
} from "../billing-sync.server";
import {
  getArProductsMaxForPlan,
  normalizeShopifyPlanKey,
} from "../billing-plans.server.js";
import { registerWebhooks } from "../shopify.server";
import process from "node:process";

function formatSupabaseBootstrapError(identifier, status, text) {
  const raw = String(text || "").trim();
  if (!raw) return `${identifier}: HTTP ${status}`;
  try {
    const parsed = JSON.parse(raw);
    const message = parsed?.message || raw;
    const details = parsed?.details ? ` (${parsed.details})` : "";
    return `${identifier}: HTTP ${status} - ${message}${details}`;
  } catch (_err) {
    return `${identifier}: HTTP ${status} - ${raw.slice(0, 220)}`;
  }
}

async function tryForcePersistActiveBilling({
  supabaseUrl,
  supabaseKey,
  shop,
  plan = "growth",
}) {
  const headers = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  };

  const normalizedPlan = normalizeShopifyPlanKey(plan);
  const payload = {
    plan: normalizedPlan,
    billing_status: "active",
    images_included: PLAN_IMAGES[normalizedPlan] ?? PLAN_IMAGES.growth,
    price_per_extra_image: PLAN_PRICE_EXTRA[normalizedPlan] ?? PLAN_PRICE_EXTRA.growth,
    ar_products_max: getArProductsMaxForPlan(normalizedPlan),
    currency: "USD",
    updated_at: new Date().toISOString(),
  };

  // 1) PATCH direto na linha bootstrap
  try {
    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/shopify_shops?shop_domain=eq.${encodeURIComponent(shop)}`,
      {
        method: "PATCH",
        headers,
        body: JSON.stringify(payload),
      },
    );
    if (patchRes.ok) {
      const rows = await patchRes.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) {
        return { ok: true, strategy: "post-bootstrap-patch" };
      }
    } else {
      const text = await patchRes.text().catch(() => "");
      return { ok: false, error: formatSupabaseBootstrapError("force_patch", patchRes.status, text) };
    }
  } catch (err) {
    return { ok: false, error: `force_patch: ${err?.message || "unknown error"}` };
  }

  // 2) UPSERT direto como fallback
  try {
    const upsertRes = await fetch(
      `${supabaseUrl}/rest/v1/shopify_shops?on_conflict=shop_domain`,
      {
        method: "POST",
        headers: {
          ...headers,
          Prefer: "resolution=merge-duplicates,return=representation",
        },
        body: JSON.stringify({
          shop_domain: shop,
          ...payload,
        }),
      },
    );
    if (upsertRes.ok) {
      const rows = await upsertRes.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) {
        return { ok: true, strategy: "post-bootstrap-upsert" };
      }
    } else {
      const text = await upsertRes.text().catch(() => "");
      return { ok: false, error: formatSupabaseBootstrapError("force_upsert", upsertRes.status, text) };
    }
  } catch (err) {
    return { ok: false, error: `force_upsert: ${err?.message || "unknown error"}` };
  }

  return { ok: false, error: "force_persist returned no rows" };
}

export async function loader({ request }) {
  try {
    const { admin, session } = await authenticate.admin(request);
    try {
      await registerWebhooks({ session });
    } catch (webhookErr) {
      console.warn("[api.billing.sync] registerWebhooks failed:", webhookErr);
    }

    // Sync autoritativo: se houver assinatura ACTIVE na Shopify, persiste active no Supabase
    let authoritativeGraphqlError = null;
    try {
      const activeResponse = await admin.graphql(`#graphql
        query BillingSyncActiveSubscription {
          currentAppInstallation {
            activeSubscriptions {
              id
              name
              status
        lineItems {
          id
          plan {
            pricingDetails {
              ... on AppRecurringPricing {
                price { amount currencyCode }
                interval
                planHandle
              }
            }
          }
        }
            }
          }
        }
      `);
      const activeJson = await activeResponse.json();
      const gqlErrors = Array.isArray(activeJson?.errors) ? activeJson.errors : [];
      if (gqlErrors.length === 0) {
        const activeSubscriptions = activeJson?.data?.currentAppInstallation?.activeSubscriptions || [];
        const active = activeSubscriptions.find(
          (sub) => String(sub?.status || "").toUpperCase() === "ACTIVE",
        );
        if (active) {
          const recurringAmount = extractRecurringAmountFromSubscription(active);
          const planHandle = extractPlanHandleFromSubscription(active);
          const interval = extractRecurringIntervalFromSubscription(active);
          const plan = resolvePlanFromSubscription({
            subscriptionName: active?.name || "",
            recurringAmount,
            planHandle,
            interval,
          });
          const normalizedPlan = normalizeShopifyPlanKey(plan);
          const saved = await writeBillingToSupabase(session.shop, {
            plan: normalizedPlan,
            billingStatus: "active",
            admin,
          });
          if (saved) {
            return Response.json({
              ok: true,
              shop: session.shop,
              plan: saved.plan,
              imagesIncluded: saved.imagesIncluded,
              pricePerExtra: saved.pricePerExtra,
            });
          }
        }
      }
    } catch (authoritativeErr) {
      authoritativeGraphqlError = await describeShopifyGraphqlError(authoritativeErr);
      console.warn(
        "[api.billing.sync] authoritative active sync failed:",
        authoritativeGraphqlError.summary,
      );
    }

    let result = await syncBillingFromShopify(admin, session.shop);
    if (!result) {
      const env = process.env || {};
      const supabaseUrl = env.VITE_SUPABASE_URL || env.SUPABASE_URL || "";
      const supabaseKey =
        env.SUPABASE_SERVICE_ROLE_KEY ||
        env.VITE_SUPABASE_ANON_KEY ||
        env.SUPABASE_ANON_KEY ||
        "";
      const diagnostics = {
        hasSupabaseUrl: Boolean(supabaseUrl),
        hasServiceRoleKey: Boolean(env.SUPABASE_SERVICE_ROLE_KEY),
        hasAnySupabaseKey: Boolean(supabaseKey),
        bootstrapAttempted: false,
        bootstrapSucceeded: false,
        bootstrapStrategy: null,
        bootstrapErrors: [],
      };

      const hasShopifyHttpError = Boolean(authoritativeGraphqlError?.status);
      if (supabaseUrl && supabaseKey && !hasShopifyHttpError) {
        diagnostics.bootstrapAttempted = true;
        const headers = {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          "Content-Type": "application/json",
          // Insert-only: never overwrite an existing store's billing_status, plan, or usage counters
          Prefer: "resolution=ignore-duplicates,return=representation",
        };
        const identifiers = ["shop_domain", "shop", "domain"];
        for (const identifier of identifiers) {
          const body = {
            shop_domain: session.shop,
            [identifier]: session.shop,
            plan: "growth",
            billing_status: "inactive",
            images_included: 0,
            price_per_extra_image: 0,
            ar_products_max: getArProductsMaxForPlan("growth"),
            images_used_month: 0,
            free_images_used: 0,
            currency: "USD",
            updated_at: new Date().toISOString(),
          };
          try {
            const res = await fetch(
              `${supabaseUrl}/rest/v1/shopify_shops?on_conflict=${encodeURIComponent(identifier)}`,
              {
                method: "POST",
                headers,
                body: JSON.stringify(body),
              },
            );
            if (res.ok) {
              diagnostics.bootstrapSucceeded = true;
              diagnostics.bootstrapStrategy = identifier;
              break;
            }
            const text = await res.text().catch(() => "");
            diagnostics.bootstrapErrors.push(formatSupabaseBootstrapError(identifier, res.status, text));
          } catch (err) {
            diagnostics.bootstrapErrors.push(`${identifier}: ${err?.message || "unknown error"}`);
          }
        }
      }

      if (diagnostics.bootstrapSucceeded) {
        result = await syncBillingFromShopify(admin, session.shop);

        // Caso clássico: bootstrap cria loja, mas writeBillingToSupabase/sync falham por schema/RLS.
        // Só força "active" no Supabase se a Shopify ainda tiver assinatura ACTIVE (evita Pro→ondemand ou ativar sem pagamento).
        if (!result) {
          let forcePlan = "growth";
          let shopifyHasActive = false;
          try {
            const forceCheckResponse = await admin.graphql(`#graphql
              query BillingSyncForceCheckActive {
                currentAppInstallation {
                  activeSubscriptions {
                    id
                    name
                    status
                    lineItems {
                      id
                      plan {
                        pricingDetails {
                          ... on AppRecurringPricing {
                            price { amount currencyCode }
                            interval
                            planHandle
                          }
                        }
                      }
                    }
                  }
                }
              }
            `);
            const forceCheckJson = await forceCheckResponse.json();
            const subs =
              forceCheckJson?.data?.currentAppInstallation?.activeSubscriptions || [];
            const active = subs.find(
              (s) => String(s?.status || "").toUpperCase() === "ACTIVE",
            );
            if (active) {
              shopifyHasActive = true;
              const recurringAmount = extractRecurringAmountFromSubscription(active);
              const planHandle = extractPlanHandleFromSubscription(active);
              const interval = extractRecurringIntervalFromSubscription(active);
              const resolved = resolvePlanFromSubscription({
                subscriptionName: active?.name || "",
                recurringAmount,
                planHandle,
                interval,
              });
              forcePlan = normalizeShopifyPlanKey(resolved || "growth");
            }
          } catch (forceCheckErr) {
            const info = await describeShopifyGraphqlError(forceCheckErr);
            console.warn("[api.billing.sync] force-check active subscription failed:", info.summary);
          }

          if (shopifyHasActive) {
            const forced = await tryForcePersistActiveBilling({
              supabaseUrl,
              supabaseKey,
              shop: session.shop,
              plan: forcePlan,
            });
            if (forced.ok) {
              const np = normalizeShopifyPlanKey(forcePlan);
              return Response.json({
                ok: true,
                shop: session.shop,
                plan: np,
                imagesIncluded: PLAN_IMAGES[np] ?? PLAN_IMAGES.growth,
                pricePerExtra: PLAN_PRICE_EXTRA[np] ?? PLAN_PRICE_EXTRA.growth,
                forcePersistStrategy: forced.strategy,
              });
            }
            diagnostics.bootstrapErrors.push(forced.error || "force persist failed");
          }
        }
      }

      if (!result) {
        let activeSubscriptionStatus = "unknown";
        let graphqlHttpStatus = authoritativeGraphqlError?.status ?? null;
        if (authoritativeGraphqlError?.status) {
          activeSubscriptionStatus = `${authoritativeGraphqlError.code}: ${authoritativeGraphqlError.summary}`;
        } else {
          try {
            const checkResponse = await admin.graphql(`#graphql
              query BillingDebugSubscriptions {
                currentAppInstallation {
                  activeSubscriptions {
                    id
                    name
                    status
                  }
                }
              }
            `);
            const checkJson = await checkResponse.json();
            const active = checkJson?.data?.currentAppInstallation?.activeSubscriptions || [];
            activeSubscriptionStatus = active.length > 0 ? "has_active_subscription" : "no_active_subscription";
            if (Array.isArray(checkJson?.errors) && checkJson.errors.length > 0) {
              activeSubscriptionStatus = `graphql_error: ${checkJson.errors.map((e) => e?.message).filter(Boolean).join("; ")}`;
            }
          } catch (checkErr) {
            const info = await describeShopifyGraphqlError(checkErr);
            graphqlHttpStatus = info.status;
            activeSubscriptionStatus = `${info.code}: ${info.summary}`;
          }
        }

        const bootstrapErrorText = (diagnostics.bootstrapErrors || []).join(" | ");
        const needsPgcrypto = bootstrapErrorText.includes("gen_random_bytes");
        const hasUserIdFkConstraint =
          bootstrapErrorText.includes("shopify_shops_user_id_fkey") ||
          bootstrapErrorText.includes("foreign key constraint") && bootstrapErrorText.includes("user_id");
        const needsUserIdNullable =
          bootstrapErrorText.includes("null value in column \"user_id\"") ||
          bootstrapErrorText.includes("user_id");
        const widgetKeyNotNullError =
          bootstrapErrorText.includes("null value in column \"key\" of relation \"widget_keys\"") ||
          bootstrapErrorText.includes("null value in column \"name\" of relation \"widget_keys\"") ||
          (bootstrapErrorText.includes("widget_keys") && bootstrapErrorText.includes("not-null constraint"));
        const resolutionHint =
          graphqlHttpStatus === 403
            ? "Shopify Admin API rejected the request with HTTP 403. Check the app IP allowlist in Shopify Dev Dashboard or app scopes."
          : graphqlHttpStatus === 401
            ? "Shopify Admin API rejected the session token with HTTP 401. Re-open the app from Shopify Admin to refresh the session."
          : needsPgcrypto
            ? "Detected missing gen_random_bytes in DB runtime. Run SQL file: supabase_compat_gen_random_bytes.sql (then retry sync)."
          : widgetKeyNotNullError
            ? "Detected widget_keys trigger/constraints blocking shop creation. Run SQL file: supabase_fix_widget_keys_trigger_non_blocking.sql"
          : hasUserIdFkConstraint
            ? "Detected FK on shopify_shops.user_id. Inserts for new Shopify stores must keep user_id NULL (or use a valid users.id)."
          : needsUserIdNullable
            ? "Detected schema requiring user_id on shopify_shops. Run SQL file: supabase_fix_shopify_shops_user_id_nullable.sql"
            : null;

        const errorMessage =
          graphqlHttpStatus === 403
            ? "Shopify Admin API returned HTTP 403 during billing sync. Check the app IP allowlist in Shopify Dev Dashboard or app scopes."
            : graphqlHttpStatus === 401
              ? "Shopify Admin API returned HTTP 401 during billing sync. Reload the app in Shopify Admin to refresh authentication."
              : "Sync did not persist billing. Verify Supabase write permissions (service role/RLS) and Shopify active subscription state.";

        return Response.json(
          {
            ok: false,
            error: errorMessage,
            shop: session.shop,
            activeSubscriptionStatus,
            diagnostics,
            resolutionHint,
            detail: diagnostics.bootstrapErrors?.[0] || null,
          },
          { status: graphqlHttpStatus === 401 ? 401 : 500 },
        );
      }
    }

    return Response.json({
      ok: true,
      shop: session.shop,
      plan: result.plan,
      imagesIncluded: result.imagesIncluded,
      pricePerExtra: result.pricePerExtra,
    });
  } catch (err) {
const __authResponse = err instanceof Response
      ? (err.status >= 300 && err.status < 400
          ? err
          : new Response(null, { status: err.status === 403 ? 403 : 401 }))
      : null;
    if (__authResponse) return __authResponse;
        console.error("[api.billing.sync]", err);
    return Response.json(
      { ok: false, error: err.message || "Sync failed" },
      { status: 500 }
    );
  }
}
