import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { User, Ruler, Weight } from 'lucide-react';
import { widgetTranslations, type WidgetTranslationKey } from '../locales/widget-translations';
import { MANNEQUIN_URLS_FEMALE, MANNEQUIN_URLS_MALE, preloadMannequinsForGender } from '../utils/mannequinAssets';
import { assessAgeGate } from '../measurement/ageGate';
import { BODY_TYPE_PROFILES, FIT_PREFERENCE_FACTORS } from '../measurement/bodyProfile';

interface SizeCalculatorProps {
  onComplete: (data: SizeCalculatorData) => void;
  /** Rodapé sem «Voltar»; navegação fica a cargo do embed (ex. botão flutuante). */
  onBack?: () => void;
  /** Se definido, mostra o link «Continuar sem foto» abaixo do CTA principal. */
  onContinueWithoutPhoto?: (data: SizeCalculatorData) => void;
  /** Layout hero: rodapé com botão branco (texto primário) e link branco. */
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
  initial: { opacity: 0, y: 10 },
  animate: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.32, ease: bodyTypeEase },
  },
  exit: {
    opacity: 0,
    y: -8,
    transition: { duration: 0.22, ease: bodyTypeEase },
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
  const accentColor =
    (primaryColor && String(primaryColor).trim()) || '#810707';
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
    const t = window.setTimeout(() => preloadMannequinsForGender(other), 350);
    return () => clearTimeout(t);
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

  const selectedMannequinOutline = heroFooterCTAs
    ? { borderColor: '#ffffff', boxShadow: '0 0 0 2px #ffffff' }
    : { borderColor: accentColor, boxShadow: `0 0 0 2px ${accentColor}` };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-2.5">
        <h2 className="text-lg font-bold text-gray-900 mb-2">{t('sizeCalculatorTitle')}</h2>

        <div className="space-y-2.5">
          {!forcedGender && (
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1.5">{t('genderLabel')}</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setGender('female');
                    setBodyTypeIndex(null);
                  }}
                  style={gender === 'female' ? { backgroundColor: accentColor } : {}}
                  className={`py-1.5 px-3 text-sm rounded-lg font-medium transition-colors ${
                    gender === 'female'
                      ? 'text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {t('female')}
                </button>
                <button
                  onClick={() => {
                    setGender('male');
                    setBodyTypeIndex(null);
                  }}
                  style={gender === 'male' ? { backgroundColor: accentColor } : {}}
                  className={`py-1.5 px-3 text-sm rounded-lg font-medium transition-colors ${
                    gender === 'male'
                      ? 'text-white'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                  }`}
                >
                  {t('male')}
                </button>
              </div>
            </div>
          )}

          <div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <div className="min-w-0">
                <label className="block text-xs font-medium text-gray-700 mb-1 flex items-center gap-1.5 truncate">
                  <Ruler className="w-3.5 h-3.5 shrink-0" />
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
                  style={{ outline: 'none' }}
                  onFocus={(e) => {
                    e.target.style.borderColor = accentColor;
                    e.target.style.boxShadow = `0 0 0 2px ${accentColor}33`;
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = '#d1d5db';
                    e.target.style.boxShadow = 'none';
                  }}
                  className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-lg transition-all"
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-medium text-gray-700 mb-1 flex items-center gap-1.5 truncate">
                  <Weight className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t('weightLabel')}</span>
                </label>
                <input
                  ref={weightInputRef}
                  type="number"
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder={t('weightPlaceholder')}
                  style={{ outline: 'none' }}
                  onFocus={(e) => {
                    e.target.style.borderColor = accentColor;
                    e.target.style.boxShadow = `0 0 0 2px ${accentColor}33`;
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = '#d1d5db';
                    e.target.style.boxShadow = 'none';
                  }}
                  className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-lg transition-all"
                />
              </div>

              <div className="col-span-2 sm:col-span-1 min-w-0">
                <label className="block text-xs font-medium text-gray-700 mb-1 truncate">{t('ageLabel')}</label>
                <input
                  type="number"
                  min={18}
                  max={100}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder={t('agePlaceholder')}
                  className="w-full px-2.5 py-1.5 text-sm border border-gray-300 rounded-lg"
                />
              </div>
            </div>
            <label className="mt-1.5 flex items-start gap-2 text-xs leading-snug text-gray-700">
              <input
                type="checkbox"
                checked={confirmedAdult}
                onChange={(e) => setConfirmedAdult(e.target.checked)}
                className="mt-0.5 shrink-0"
              />
              <span>{t('confirmAdult')}</span>
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1.5 flex items-center gap-1.5">
              <User className="w-4 h-4" />
              {t('bodyTypeQuestion')}
            </label>
            <div className="relative overflow-hidden">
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
                        className={`relative aspect-[3/4] rounded-lg overflow-hidden border-2 transition-all ${
                          bodyTypeIndex === index
                            ? ''
                            : 'border-gray-200 hover:border-gray-300'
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
                  {/* Mobile: Segunda linha com 2 imagens centralizadas entre as lacunas */}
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
                        className={`relative aspect-[3/4] rounded-lg overflow-hidden border-2 transition-all ${
                          bodyTypeIndex === index + 3
                            ? ''
                            : 'border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <motion.img
                          src={type.image}
                          alt={t(type.labelKey as WidgetTranslationKey)}
                          className="w-full h-full object-cover object-top"
                          loading="lazy"
                          decoding="async"
                          initial={{ opacity: 0.85, scale: 1.02 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                        />
                      </button>
                    ))}
                  </div>
                  {/* Desktop: Todas as 5 imagens em uma linha */}
                  <div className="hidden md:grid grid-cols-5 gap-2">
                    {bodyTypes.map((type, index) => (
                      <button
                        key={`${gender}-d-${index}`}
                        type="button"
                        onClick={() => setBodyTypeIndex(index)}
                        style={bodyTypeIndex === index ? selectedMannequinOutline : {}}
                        className={`relative aspect-[3/4] rounded-lg overflow-hidden border-2 transition-all ${
                          bodyTypeIndex === index
                            ? ''
                            : 'border-gray-200 hover:border-gray-300'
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
            <label className="block text-xs font-medium text-gray-700 mb-2">
              {t('fitPreferenceLabel')}
            </label>
            <div className={heroFooterCTAs ? 'rounded-2xl border border-white px-3 py-2' : 'px-2'}>
              {/* Slider Container */}
              <div className="relative">
                {/* Linha do slider */}
                <div className="absolute top-1/2 left-0 right-0 h-1 bg-gray-200 rounded-full -translate-y-1/2" />

                {/* Barra de progresso */}
                <motion.div
                  className="omafit-fit-slider-fill absolute top-1/2 left-0 h-1 rounded-full -translate-y-1/2 transition-all duration-300"
                  style={{
                    backgroundColor: accentColor,
                    width: `${fitIndex * 50}%`,
                  }}
                />

                {/* Pontos clicáveis */}
                <div className="relative flex justify-between items-center">
                  {fitOptions.map((option, index) => (
                    <button
                      key={index}
                      onClick={() => setFitIndex(index)}
                      className="flex flex-col items-center gap-2 z-10"
                      type="button"
                    >
                      {/* Círculo do ponto */}
                      <motion.div
                        layout
                        className={`${
                          fitIndex === index ? 'omafit-fit-slider-dot-active ' : ''
                        }w-6 h-6 rounded-full transition-all duration-300 ${
                          heroFooterCTAs
                            ? fitIndex === index
                              ? 'border-2 border-white shadow-lg scale-110'
                              : 'border-2 border-white/75 bg-white/15 hover:scale-105 hover:border-white'
                            : fitIndex === index
                              ? 'border-4 border-white shadow-lg scale-110'
                              : 'border-4 border-gray-300 bg-white hover:scale-105'
                        }`}
                        style={fitIndex === index ? { backgroundColor: accentColor } : {}}
                      />
                      {/* Label */}
                      <span
                        className={`text-sm font-medium transition-colors ${
                          fitIndex === index ? 'text-gray-900' : 'text-gray-500'
                        }`}
                      >
                        {t(option.labelKey as WidgetTranslationKey)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t border-gray-200 px-4 py-2.5 flex flex-col items-stretch w-full max-w-sm mx-auto gap-2">
        <button
          type="button"
          onClick={handleContinueToPhoto}
          disabled={!height || !weight || bodyTypeIndex === null}
          style={
            heroFooterCTAs
              ? undefined
              : !height || !weight || bodyTypeIndex === null
                ? {}
                : { backgroundColor: accentColor }
          }
          className={`w-full py-2 px-4 rounded-lg transition-all font-medium disabled:cursor-not-allowed ${
            heroFooterCTAs
              ? 'omafit-hero-calculator-primary-cta border border-white/95 shadow-sm hover:opacity-95 disabled:border-white/35'
              : !height || !weight || bodyTypeIndex === null
                ? 'text-white disabled:bg-gray-300'
                : 'text-white hover:opacity-90 disabled:bg-gray-300'
          }`}
        >
          {t('continueToPhotoSubmit')}
        </button>
        {onContinueWithoutPhoto && (
          <button
            type="button"
            onClick={handleContinueWithoutPhotoClick}
            disabled={!height || !weight || bodyTypeIndex === null}
            className={`w-full text-sm font-medium underline underline-offset-2 disabled:opacity-50 disabled:cursor-not-allowed bg-transparent border-0 cursor-pointer ${
              heroFooterCTAs ? 'omafit-hero-calculator-skip-link' : ''
            }`}
            style={heroFooterCTAs ? undefined : { color: accentColor }}
          >
            {t('continueWithoutPhotoLink')}
          </button>
        )}
      </div>
    </div>
  );
}
