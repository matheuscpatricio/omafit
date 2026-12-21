import { Loader2 } from 'lucide-react';
import type { WidgetTranslationKey } from '../../locales/widget-translations';
import { ShopperProfilePrompt } from '../ShopperProfilePrompt';

type Translate = (key: WidgetTranslationKey) => string;

type Props = {
  variant: 'stacked' | 'embed';
  isHeroLayout: boolean;
  primaryColor: string;
  contrastText: string;
  t: Translate;
  shopperProfileLoading: boolean;
  showRestorePrompt: boolean;
  onContinueRestore: () => void;
  onUpdateMeasurements: () => void;
  onForgetProfile: () => void;
  forgetting: boolean;
  onStart: () => void;
};

export function TryOnInfoStartActions({
  variant,
  primaryColor,
  contrastText,
  t,
  shopperProfileLoading,
  showRestorePrompt,
  onContinueRestore,
  onUpdateMeasurements,
  onForgetProfile,
  forgetting,
  onStart,
}: Props) {
  if (shopperProfileLoading) {
    return (
      <div className="omafit-shopper-restore-loading flex w-full items-center justify-center gap-2 rounded-[20px] border border-black/[0.08] bg-white/95 px-4 py-3 text-sm text-[#6E6E73] shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)]">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        <span>{t('shopperProfileLoading')}</span>
      </div>
    );
  }

  if (showRestorePrompt) {
    return (
      <ShopperProfilePrompt
        mode="restore"
        primaryColor={primaryColor}
        contrastText={contrastText}
        t={t}
        onContinue={onContinueRestore}
        onUpdateMeasurements={onUpdateMeasurements}
        onForget={onForgetProfile}
        forgetting={forgetting}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onStart}
      style={{
        backgroundColor: primaryColor,
        color: contrastText,
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className={`omafit-apple-cta-primary flex h-12 w-full items-center justify-center rounded-full px-6 font-semibold shadow-sm transition-all duration-200 hover:brightness-95 active:scale-[0.99] ${
        variant === 'embed' ? 'text-[15px]' : 'text-base'
      }`}
    >
      {t('startNow')}
    </button>
  );
}
