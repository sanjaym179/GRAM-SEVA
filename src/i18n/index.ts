import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import hi from './locales/hi.json';
import kn from './locales/kn.json';
import ml from './locales/ml.json';
import ta from './locales/ta.json';
import te from './locales/te.json';

export type SupportedLanguage = 'en' | 'kn' | 'hi' | 'te' | 'ta' | 'ml';

export const LANGUAGE_STORAGE_KEY = 'gramseva-language';

export interface LanguageOption {
  code: SupportedLanguage;
  nativeName: string;
  englishName: string;
  intlLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', nativeName: 'English', englishName: 'English', intlLocale: 'en-IN' },
  { code: 'kn', nativeName: 'ಕನ್ನಡ', englishName: 'Kannada', intlLocale: 'kn-IN' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', intlLocale: 'hi-IN' },
  { code: 'te', nativeName: 'తెలుగు', englishName: 'Telugu', intlLocale: 'te-IN' },
  { code: 'ta', nativeName: 'தமிழ்', englishName: 'Tamil', intlLocale: 'ta-IN' },
  { code: 'ml', nativeName: 'മലയാളം', englishName: 'Malayalam', intlLocale: 'ml-IN' },
];

export function isSupportedLanguage(value: string | null | undefined): value is SupportedLanguage {
  return SUPPORTED_LANGUAGES.some((lang) => lang.code === value);
}

function getInitialLanguage(): SupportedLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (isSupportedLanguage(stored)) return stored;
  } catch {
    // Ignore storage access errors
  }
  return 'en';
}

const initialLanguage = getInitialLanguage();

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    kn: { translation: kn },
    hi: { translation: hi },
    te: { translation: te },
    ta: { translation: ta },
    ml: { translation: ml },
  },
  lng: initialLanguage,
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

if (typeof document !== 'undefined') {
  document.documentElement.lang = initialLanguage;
}

export default i18n;
