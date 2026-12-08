import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  isSupportedLanguage,
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  type LanguageOption,
  type SupportedLanguage,
} from '../i18n';

interface LanguageContextValue {
  language: SupportedLanguage;
  currentLanguage: LanguageOption;
  languages: LanguageOption[];
  intlLocale: string;
  setLanguage: (lang: SupportedLanguage) => void;
  translateCategory: (category: string) => string;
  translateCategoryDescription: (category: string) => string;
  translatePriority: (priority: string) => string;
  translateStatus: (status: string) => string;
  translateDepartment: (department: string | null | undefined) => string;
  formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const [language, setLanguageState] = useState<SupportedLanguage>(() =>
    isSupportedLanguage(i18n.language) ? i18n.language : 'en',
  );

  const setLanguage = useCallback(
    (nextLang: SupportedLanguage) => {
      setLanguageState(nextLang);
      void i18n.changeLanguage(nextLang);
      try {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLang);
      } catch {
        // Ignore storage write errors
      }
      if (typeof document !== 'undefined') {
        document.documentElement.lang = nextLang;
      }
    },
    [i18n],
  );

  useEffect(() => {
    const syncFromI18n = (lng: string) => {
      if (isSupportedLanguage(lng)) {
        setLanguageState(lng);
        if (typeof document !== 'undefined') {
          document.documentElement.lang = lng;
        }
      }
    };
    i18n.on('languageChanged', syncFromI18n);
    return () => {
      i18n.off('languageChanged', syncFromI18n);
    };
  }, [i18n]);

  const currentLanguage = useMemo(
    () => SUPPORTED_LANGUAGES.find((item) => item.code === language) ?? SUPPORTED_LANGUAGES[0],
    [language],
  );

  const translateCategory = useCallback(
    (category: string) => t(`categories.${category}`, { defaultValue: category }),
    [t],
  );

  const translateCategoryDescription = useCallback(
    (category: string) => t(`categoryDescriptions.${category}`, { defaultValue: '' }),
    [t],
  );

  const translatePriority = useCallback(
    (priority: string) => t(`priorities.${priority}`, { defaultValue: priority }),
    [t],
  );

  const translateStatus = useCallback(
    (status: string) => t(`statuses.${status}`, { defaultValue: status }),
    [t],
  );

  const translateDepartment = useCallback(
    (department: string | null | undefined) => {
      const value = department || 'Pending Assignment';
      return t(`departments.${value}`, { defaultValue: value });
    },
    [t],
  );

  const formatDate = useCallback(
    (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => {
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return new Intl.DateTimeFormat(currentLanguage.intlLocale, options).format(date);
    },
    [currentLanguage.intlLocale],
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      currentLanguage,
      languages: SUPPORTED_LANGUAGES,
      intlLocale: currentLanguage.intlLocale,
      setLanguage,
      translateCategory,
      translateCategoryDescription,
      translatePriority,
      translateStatus,
      translateDepartment,
      formatDate,
    }),
    [
      language,
      currentLanguage,
      setLanguage,
      translateCategory,
      translateCategoryDescription,
      translatePriority,
      translateStatus,
      translateDepartment,
      formatDate,
    ],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}
