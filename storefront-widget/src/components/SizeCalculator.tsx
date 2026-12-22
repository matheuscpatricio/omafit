import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { widgetTranslations, type WidgetTranslationKey } from '../locales/widget-translations';
import { MANNEQUIN_URLS_FEMALE, MANNEQUIN_URLS_MALE, preloadMannequinsForGender } from '../utils/mannequinAssets';
import { contrastTextOnHex } from '../utils/contrastText';
import { assessAgeGate } from '../measurement/ageGate';
import { BODY_TYPE_PROFILES, FIT_PREFERENCE_FACTORS } from '../measurement/bodyProfile';

interface SizeCalculatorProps {
  onComplete: (data: SizeCalculatorData) => void;
  /** Rodapé sem «Voltar»; navegação fica a cargo do embed (ex. botão flutuante). */
  onBack?: () => void;
  /** Se definido, mostra o botão secundário «Continuar sem foto» abaixo do CTA principal. */
  onContinueWithoutPhoto?: (data: SizeCalculatorData) => void;
  /** Layout hero: mantém prop por compatibilidade; o tema Apple HIG Light usa superfícies foscas claras com contraste automático. */
  heroFooterCTAs?: boolean;
  primaryColor?: string;
  defaultGender?: 'male' | 'female' | 'unisex';
  forcedGender?: 'male' | 'female' | null;
  language?: 'pt' | 'es' | 'en';
}

export interface SizeCalculatorData {
  gender: 'male' | 'female';
  height: number;
  weight: number;
  bodyType: number;
  fit: number;
  bodyTypeIndex?: number;
  fitIndex?: number;
  ageYears?: number;
  confirmedAdult?: boolean;
}

const bodyTypesMale = [
  { labelKey: 'bodyTypeLabelBalanced', factor: 1.0, image: MANNEQUIN_URLS_MALE[0], descriptionKey: 'bodyTypeDescBalanced' },
  { labelKey: 'bodyTypeLabelWiderChest', factor: 1.04, image: MANNEQUIN_URLS_MALE[1], descriptionKey: 'bodyTypeDescWiderChest' },
  { labelKey: 'bodyTypeLabelWideTorso', factor: 1.06, image: MANNEQUIN_URLS_MALE[2], descriptionKey: 'bodyTypeDescWideTorso' },
  { labelKey: 'bodyTypeLabelVeryWideChest', factor: 1.1, image: MANNEQUIN_URLS_MALE[3], descriptionKey: 'bodyTypeDescVeryWideChest' },
  { labelKey: 'bodyTypeLabelWideWaist', factor: 1.15, image: MANNEQUIN_URLS_MALE[4], descriptionKey: 'bodyTypeDescWideWaist' },
];

const bodyTypesFemale = [
  { labelKey: 'bodyTypeLabelBalanced', factor: 1.0, image: MANNEQUIN_URLS_FEMALE[0], descriptionKey: 'bodyTypeDescBalanced' },
  { labelKey: 'bodyTypeLabelWiderChest', factor: 1.04, image: MANNEQUIN_URLS_FEMALE[1], descriptionKey: 'bodyTypeDescWiderChest' },
  { labelKey: 'bodyTypeLabelWideTorso', factor: 1.06, image: MANNEQUIN_URLS_FEMALE[2], descriptionKey: 'bodyTypeDescWideTorso' },
  { labelKey: 'bodyTypeLabelVeryWideChest', factor: 1.1, image: MANNEQUIN_URLS_FEMALE[3], descriptionKey: 'bodyTypeDescVeryWideChest' },
  { labelKey: 'bodyTypeLabelWideWaist', factor: 1.15, image: MANNEQUIN_URLS_FEMALE[4], descriptionKey: 'bodyTypeDescWideWaist' },
];

const fitOptions = [
  { labelKey: 'fitTight', factor: FIT_PREFERENCE_FACTORS[0] },
  { labelKey: 'fitRegular', factor: FIT_PREFERENCE_FACTORS[1] },
  { labelKey: 'fitLoose', factor: FIT_PREFERENCE_FACTORS[2] },
];

const bodyTypeEase = [0.22, 1, 0.36, 1] as const;

const bodyTypeGalleryMotion = {
  initial: { opacity: 0, y: 8 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.2, ease: bodyTypeEase },
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: { duration: 0.16, ease: bodyTypeEase },
  },
};

export function SizeCalculator({
  onComplete,
  onContinueWithoutPhoto,
  heroFooterCTAs = false,
  primaryColor = '#810707',
  defaultGender = 'female',
  forcedGender = null,
  language = 'en',
}: SizeCalculatorProps) {
  // Usar defaultGender como valor inicial, convertendo 'unisex' para 'female'
  const initialGender = (forcedGender || (defaultGender === 'unisex' ? 'female' : defaultGender)) as 'male' | 'female';
  const [gender, setGender] = useState<'male' | 'female'>(initialGender);
  const [height, setHeight] = useState<string>('');
  const [weight, setWeight] = useState<string>('');
  const [bodyTypeIndex, setBodyTypeIndex] = useState<number | null>(null);
  const [fitIndex, setFitIndex] = useState<number>(1);
  const [age, setAge] = useState<string>('');
  const [confirmedAdult, setConfirmedAdult] = useState(false);
  const weightInputRef = useRef<HTMLInputElement>(null);

  const t = (key: WidgetTranslationKey) => widgetTranslations[language][key] || widgetTranslations.en[key] || key;
  const accentColor = (primaryColor && String(primaryColor).trim()) || '#1D1D1F';
  const accentContrast = contrastTextOnHex(accentColor);
  const bodyTypes = gender === 'male' ? bodyTypesMale : bodyTypesFemale;

  useEffect(() => {
    if (!forcedGender) return;
    setGender(forcedGender);
    setBodyTypeIndex(null);
  }, [forcedGender]);

  useEffect(() => {
    preloadMannequinsForGender(gender);
    if (forcedGender) return;
    const other: 'male' | 'female' = gender === 'male' ? 'female' : 'male';
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(() => preloadMannequinsForGender(other), { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(() => preloadMannequinsForGender(other), 350);
    return () => clearTimeout(timer);
  }, [gender, forcedGender]);

  const getValidatedData = (): SizeCalculatorData | null => {
    if (!height || !weight || bodyTypeIndex === null) {
      alert(t('fillAllFields'));
      return null;
    }

    const heightNum = parseFloat(height);
    const weightNum = parseFloat(weight);

    const ageYears = age.trim() ? Number(age) : null;
    if (age.trim() && !Number.isFinite(ageYears)) {
      alert(t('invalidBodyMessage'));
      return null;
    }
    const gate = assessAgeGate({
      heightCm: heightNum,
      weightKg: weightNum,
      ageYears,
      confirmedAdult: confirmedAdult || (typeof ageYears === 'number' && ageYears >= 18),
    });
    if (!gate.ok) {
      const messageKey = gate.reason === 'underage'
        ? 'underageMessage'
        : gate.reason === 'child_like'
          ? 'childLikeMessage'
          : gate.reason === 'confirm_adult'
            ? 'confirmAdultMessage'
            : 'invalidBodyMessage';
      alert(t(messageKey));
      return null;
    }

    return {
      gender,
      height: heightNum,
      weight: weightNum,
      bodyType: BODY_TYPE_PROFILES[bodyTypeIndex].primary,
      fit: fitOptions[fitIndex].factor,
      bodyTypeIndex,
      fitIndex,
      ageYears: typeof ageYears === 'number' ? ageYears : undefined,
      confirmedAdult: true,
    };
  };

  const handleContinueToPhoto = () => {
    const data = getValidatedData();
    if (data) onComplete(data);
  };

  const handleContinueWithoutPhotoClick = () => {
    if (!onContinueWithoutPhoto) return;
    const data = getValidatedData();
    if (data) onContinueWithoutPhoto(data);
  };

  const selectedMannequinOutline = {
    borderColor: accentColor,
    boxShadow: `0 0 0 2px ${accentColor}`,
  };

  const isSubmitDisabled = !height || !weight || bodyTypeIndex === null;

  const inputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    e.target.style.backgroundColor = '#FFFFFF';
    e.target.style.borderColor = accentColor;
    e.target.style.boxShadow = `0 0 0 3px ${accentColor}26`;
  };

  const inputBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    e.target.style.backgroundColor = '#F5F5F7';
    e.target.style.borderColor = 'rgba(0, 0, 0, 0.08)';
    e.target.style.boxShadow = 'none';
  };

  const surfaceClass = heroFooterCTAs
    ? 'omafit-hero-glass mx-auto w-full max-w-2xl rounded-[24px] border border-white/55 bg-white/85 p-3 sm:p-6 shadow-[0_16px_40px_-14px_rgba(0,0,0,0.14)] backdrop-blur-[22px]'
    : 'omafit-apple-card mx-auto w-full max-w-2xl rounded-[22px] border border-black/[0.08] bg-white p-3 sm:p-6 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.08)]';

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 sm:px-4 sm:py-3">
        <div className={surfaceClass}>
          <h2 className="mb-2.5 text-base font-semibold tracking-[-0.025em] text-[#1D1D1F] sm:mb-4 sm:text-xl">
            {t('sizeCalculatorTitle')}
          </h2>

          <div className="space-y-2.5 md:space-y-4">
            {!forcedGender && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#6E6E73]">
                  {t('genderLabel')}
                </label>
                <div
                  className="omafit-apple-segmented grid grid-cols-2 gap-1 rounded-[14px] p-[3px]"
                  style={{ backgroundColor: 'rgba(118, 118, 128, 0.12)' }}
                  role="radiogroup"
                  aria-label={t('genderLabel')}
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={gender === 'female'}
                    onClick={() => {
                      setGender('female');
                      setBodyTypeIndex(null);
                    }}
                    className={`rounded-[11px] px-3 py-2 text-sm transition-all duration-200 ${
                      gender === 'female'
                        ? 'bg-white font-semibold text-[#1D1D1F] shadow-[0_2px_8px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)]'
                        : 'font-medium text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                    style={{ transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                  >
                    {t('female')}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={gender === 'male'}
                    onClick={() => {
                      setGender('male');
                      setBodyTypeIndex(null);
                    }}
                    className={`rounded-[11px] px-3 py-2 text-sm transition-all duration-200 ${
                      gender === 'male'
                        ? 'bg-white font-semibold text-[#1D1D1F] shadow-[0_2px_8px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)]'
                        : 'font-medium text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                    style={{ transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                  >
                    {t('male')}
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="grid grid-cols-3 gap-2 md:gap-2.5">
                <div className="min-w-0">
                  <label className="mb-1.5 flex items-center gap-1.5 truncate text-xs font-medium text-[#6E6E73]">
                    <span className="truncate">{t('heightLabel')}</span>
                  </label>
                  <input
                    type="number"
                    value={height}
                    onChange={(e) => {
                      const value = e.target.value;
                      setHeight(value);
                      if (value.length === 3) {
                        weightInputRef.current?.focus();
                      }
                    }}
                    placeholder={t('heightPlaceholder')}
                    style={{
                      outline: 'none',
                      backgroundColor: '#F5F5F7',
                      borderColor: 'rgba(0, 0, 0, 0.08)',
                    }}
                    onFocus={inputFocus}
                    onBlur={inputBlur}
                    className="omafit-apple-input w-full rounded-2xl border px-2.5 py-2 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 md:px-3.5 md:py-2.5"
                  />
                </div>

                <div className="min-w-0">
                  <label className="mb-1.5 flex items-center gap-1.5 truncate text-xs font-medium text-[#6E6E73]">
                    <span className="truncate">{t('weightLabel')}</span>
                  </label>
                  <input
                    ref={weightInputRef}
                    type="number"
                    value={weight}
                    onChange={(e) => setWeight(e.target.value)}
                    placeholder={t('weightPlaceholder')}
                    style={{
                      outline: 'none',
                      backgroundColor: '#F5F5F7',
                      borderColor: 'rgba(0, 0, 0, 0.08)',
                    }}
                    onFocus={inputFocus}
                    onBlur={inputBlur}
                    className="omafit-apple-input w-full rounded-2xl border px-2.5 py-2 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 md:px-3.5 md:py-2.5"
                  />
                </div>

                <div className="min-w-0">
                  <label className="mb-1.5 block truncate text-xs font-medium text-[#6E6E73]">
                    {t('ageLabel')}
                  </label>
                  <input
                    type="number"
                    min={18}
                    max={100}
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    placeholder={t('agePlaceholder')}
                    style={{
                      outline: 'none',
                      backgroundColor: '#F5F5F7',
                      borderColor: 'rgba(0, 0, 0, 0.08)',
                    }}
                    onFocus={inputFocus}
                    onBlur={inputBlur}
                    className="omafit-apple-input w-full rounded-2xl border px-2.5 py-2 text-sm text-[#1D1D1F] placeholder:text-[#86868B] transition-all duration-200 md:px-3.5 md:py-2.5"
                  />
                </div>
              </div>
              <label className="mt-2.5 flex cursor-pointer select-none items-start gap-2 text-xs leading-snug text-[#6E6E73]">
                <input
                  type="checkbox"
                  checked={confirmedAdult}
                  onChange={(e) => setConfirmedAdult(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-black/20"
                  style={{ accentColor }}
                />
                <span>{t('confirmAdult')}</span>
              </label>
            </div>

            <div>
              <label className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#6E6E73]">
                {t('bodyTypeQuestion')}
              </label>
              <div className="relative overflow-hidden p-0.5">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={gender}
                    className="flex flex-col gap-2"
                    variants={bodyTypeGalleryMotion}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                  >
                    {/* Mobile: Primeira linha com 3 imagens */}
                    <div className="grid grid-cols-3 gap-2 md:hidden">
                      {bodyTypes.slice(0, 3).map((type, index) => (
                        <button
                          key={`${gender}-${index}`}
                          type="button"
                          onClick={() => setBodyTypeIndex(index)}
                          style={bodyTypeIndex === index ? selectedMannequinOutline : {}}
                          className={`relative aspect-[3/4] max-h-[88px] w-full overflow-hidden rounded-[14px] border bg-[#F5F5F7] transition-all duration-200 md:max-h-none md:rounded-[16px] ${
                            bodyTypeIndex === index
                              ? 'scale-[1.01]'
                              : 'border-black/[0.08] hover:border-black/20'
                          }`}
                        >
                          <motion.img
                            src={type.image}
                            alt={t(type.labelKey as WidgetTranslationKey)}
                            className="h-full w-full object-cover object-top"
                            width={240}
                            height={320}
                            loading="eager"
                            decoding="async"
                            fetchPriority={index < 2 ? 'high' : 'auto'}
                            initial={false}
                          />
                        </button>
                      ))}
                    </div>
                    {/* Mobile: Segunda linha com 2 imagens centralizadas */}
                    <div
                      className="flex justify-center gap-2 md:hidden"
                      style={{ marginLeft: 'calc((100% / 3 + 0.5rem) / 2)', marginRight: 'calc((100% / 3 + 0.5rem) / 2)' }}
                    >
                      {bodyTypes.slice(3, 5).map((type, index) => (
                        <button
                          key={`${gender}-${index + 3}`}
                          type="button"
                          onClick={() => setBodyTypeIndex(index + 3)}
                          style={{
                            width: 'calc(50% - 0.25rem)',
                            ...(bodyTypeIndex === index + 3 ? selectedMannequinOutline : {}),
                          }}
                          className={`relative aspect-[3/4] max-h-[88px] w-full overflow-hidden rounded-[14px] border bg-[#F5F5F7] transition-all duration-200 md:max-h-none md:rounded-[16px] ${
                            bodyTypeIndex === index + 3
                              ? 'scale-[1.01]'
                              : 'border-black/[0.08] hover:border-black/20'
                          }`}
                        >
                          <motion.img
                            src={type.image}
                            alt={t(type.labelKey as WidgetTranslationKey)}
                            className="h-full w-full object-cover object-top"
                            loading="lazy"
                            decoding="async"
                            initial={{ opacity: 0.9, scale: 1.01 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={{ duration: 0.2, ease: bodyTypeEase }}
                          />
                        </button>
                      ))}
                    </div>
                    {/* Desktop: Todas as 5 imagens em uma linha */}
                    <div className="hidden grid-cols-5 gap-2.5 md:grid">
                      {bodyTypes.map((type, index) => (
                        <button
                          key={`${gender}-d-${index}`}
                          type="button"
                          onClick={() => setBodyTypeIndex(index)}
                          style={bodyTypeIndex === index ? selectedMannequinOutline : {}}
                          className={`relative aspect-[3/4] max-h-[88px] w-full overflow-hidden rounded-[14px] border bg-[#F5F5F7] transition-all duration-200 md:max-h-none md:rounded-[16px] ${
                            bodyTypeIndex === index
                              ? 'scale-[1.01]'
                              : 'border-black/[0.08] hover:border-black/20'
                          }`}
                        >
                          <motion.img
                            src={type.image}
                            alt={t(type.labelKey as WidgetTranslationKey)}
                            className="h-full w-full object-cover object-top"
                            width={240}
                            height={320}
                            loading={index < 3 ? 'eager' : 'lazy'}
                            decoding="async"
                            fetchPriority={index === 0 ? 'high' : index < 3 ? 'auto' : 'low'}
                            initial={false}
                          />
                        </button>
                      ))}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#6E6E73]">
                {t('fitPreferenceLabel')}
              </label>
              <div
                className="omafit-apple-segmented grid grid-cols-3 gap-1 rounded-[14px] p-[3px]"
                style={{ backgroundColor: 'rgba(118, 118, 128, 0.12)' }}
                role="radiogroup"
                aria-label={t('fitPreferenceLabel')}
              >
                {fitOptions.map((option, index) => (
                  <button
                    key={option.labelKey}
                    type="button"
                    role="radio"
                    aria-checked={fitIndex === index}
                    onClick={() => setFitIndex(index)}
                    className={`rounded-[11px] px-2 py-2 text-xs sm:text-sm transition-all duration-200 ${
                      fitIndex === index
                        ? 'bg-white font-semibold text-[#1D1D1F] shadow-[0_2px_8px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.04)]'
                        : 'font-medium text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                    style={{ transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)' }}
                  >
                    {t(option.labelKey as WidgetTranslationKey)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-col items-stretch gap-2.5 border-t border-black/[0.08] pt-4">
            <button
              type="button"
              onClick={handleContinueToPhoto}
              disabled={isSubmitDisabled}
              style={
                isSubmitDisabled
                  ? { backgroundColor: 'rgba(0, 0, 0, 0.08)', color: '#86868B' }
                  : {
                      backgroundColor: accentColor,
                      color: accentContrast,
                      transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                    }
              }
              className="omafit-apple-cta-primary flex h-12 w-full items-center justify-center rounded-full px-6 text-[15px] font-semibold shadow-sm transition-all duration-200 hover:brightness-95 active:scale-[0.99] disabled:cursor-not-allowed disabled:shadow-none disabled:hover:brightness-100"
            >
              {t('continueToPhotoSubmit')}
            </button>
            {onContinueWithoutPhoto && (
              <button
                type="button"
                onClick={handleContinueWithoutPhotoClick}
                disabled={isSubmitDisabled}
                style={{
                  backgroundColor: 'rgba(0, 0, 0, 0.06)',
                  color: '#1D1D1F',
                  transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
                }}
                className="omafit-apple-cta-secondary flex h-10 w-full items-center justify-center rounded-full px-5 text-sm font-medium transition-all duration-200 hover:bg-black/10 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {t('continueWithoutPhotoLink')}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
