import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Menu, Monitor, Moon, Sun, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink } from 'react-router-dom';
import { useLanguage } from '../context/LanguageContext';
import { useTheme, type ThemeMode } from '../context/ThemeContext';
import { InstallPWAButton } from './InstallPWAButton';
import { NotificationCenter } from './NotificationCenter';

export function Navbar() {
  const { t } = useTranslation();
  const { resolvedTheme, themeMode, setThemeMode, toggleTheme } = useTheme();
  const { currentLanguage, languages, setLanguage } = useLanguage();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const langDropdownRef = useRef<HTMLDivElement | null>(null);

  const navLinks = [
    { to: '/', label: t('nav.home') },
    { to: '/file-complaint', label: t('nav.fileComplaint') },
    { to: '/track', label: t('nav.trackStatus') },
    { to: '/admin', label: t('nav.admin') },
  ];

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        langDropdownRef.current &&
        !langDropdownRef.current.contains(event.target as Node)
      ) {
        setLangMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const themeToggleLabel =
    resolvedTheme === 'dark' ? t('nav.switchToLight') : t('nav.switchToDark');

  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#162330]/95 backdrop-blur-sm border-b border-[#DCE5EC] dark:border-[#283A4B] transition-colors duration-200">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 lg:gap-6">
        {/* Zone 1: Brand wordmark + simple village emblem */}
        <Link
          to="/"
          onClick={() => setMobileOpen(false)}
          className="inline-flex items-center gap-2.5 text-[#172B3A] dark:text-[#F1F5F9] font-display font-bold text-lg tracking-tight whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#168C83] rounded-md"
        >
          <svg
            width="28"
            height="28"
            viewBox="0 0 32 32"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <rect width="32" height="32" rx="8" fill="#173B57" />
            <path
              d="M7 16.5L16 9L25 16.5"
              stroke="#F4A340"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M10.5 15V23.5H21.5V15"
              stroke="#FFFFFF"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M14.2 23.5V18.8H17.8V23.5"
              stroke="#168C83"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>{t('brand')}</span>
        </Link>

        {/* Zone 2: Clean text navigation links */}
        <nav className="hidden md:flex items-center gap-5 lg:gap-7" aria-label="Primary Navigation">
          {navLinks.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `relative py-5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#168C83] ${
                  isActive
                    ? 'text-[#173B57] dark:text-[#F1F5F9] font-semibold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-[#F4A340]'
                    : 'text-[#526170] dark:text-[#CBD5E1] hover:text-[#172B3A] dark:hover:text-white'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* Zone 3: Language dropdown + Theme toggle + Primary CTA + Mobile Hamburger */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          {/* Language Dropdown */}
          <div className="relative" ref={langDropdownRef}>
            <button
              type="button"
              onClick={() => setLangMenuOpen((prev) => !prev)}
              aria-haspopup="listbox"
              aria-expanded={langMenuOpen}
              aria-label={`${t('nav.language')}: ${currentLanguage.nativeName}`}
              className="inline-flex items-center gap-1.5 h-9 px-2.5 sm:px-3 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-xs font-semibold text-[#172B3A] dark:text-[#F1F5F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0" aria-hidden="true" />
              <span className="max-w-[78px] sm:max-w-none truncate">{currentLanguage.nativeName}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#526170] dark:text-[#94A3B8] transition-transform ${
                  langMenuOpen ? 'rotate-180' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {langMenuOpen && (
              <div
                role="listbox"
                aria-label={t('nav.language')}
                className="absolute right-0 mt-2 w-48 rounded-xl bg-white dark:bg-[#162330] border border-[#DCE5EC] dark:border-[#283A4B] shadow-lg py-1.5 z-50"
              >
                {languages.map((lang) => {
                  const selected = lang.code === currentLanguage.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setLanguage(lang.code);
                        setLangMenuOpen(false);
                      }}
                      className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#173B57] dark:text-[#2DD4BF] font-semibold'
                          : 'text-[#526170] dark:text-[#CBD5E1] hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] hover:text-[#172B3A] dark:hover:text-white'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span>{lang.nativeName}</span>
                        {lang.code !== 'en' && (
                          <span className="text-[11px] text-[#526170] dark:text-[#94A3B8] font-normal">
                            ({lang.englishName})
                          </span>
                        )}
                      </span>
                      {selected && <Check className="w-3.5 h-3.5 text-[#168C83] dark:text-[#2DD4BF] shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Real-time Notification Bell */}
          <NotificationCenter />

          {/* Sun / Moon Theme Toggle Button */}
          <button
            type="button"
            onClick={toggleTheme}
            title={themeToggleLabel}
            aria-label={themeToggleLabel}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] bg-[#F4F7FA] dark:bg-[#1D2D3D] hover:border-[#168C83] text-[#172B3A] dark:text-[#F4A340] transition-colors shrink-0 cursor-pointer"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>

          {/* Desktop Primary CTA */}
          <Link
            to="/file-complaint"
            className="hidden sm:inline-flex items-center justify-center px-4 py-2 text-sm font-semibold text-white bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F4A340]"
          >
            {t('nav.fileComplaint')}
          </Link>

          {/* Mobile Hamburger Button */}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#DCE5EC] dark:border-[#283A4B] text-[#172B3A] dark:text-[#F1F5F9] hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] transition-colors shrink-0 cursor-pointer"
            aria-label={mobileOpen ? t('nav.closeMenu') : t('nav.openMenu')}
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-[#DCE5EC] dark:border-[#283A4B] bg-white dark:bg-[#162330] px-4 py-3 space-y-3">
          <nav className="flex flex-col gap-1" aria-label="Mobile Navigation">
            {navLinks.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#173B57] dark:text-[#2DD4BF] font-semibold'
                      : 'text-[#526170] dark:text-[#CBD5E1] hover:bg-[#F4F7FA] dark:hover:bg-[#1D2D3D] hover:text-[#172B3A] dark:hover:text-white'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          {/* Theme Mode Selector (Light / Dark / System) inside mobile menu */}
          <div className="pt-2 border-t border-[#DCE5EC] dark:border-[#283A4B]">
            <p className="text-[11px] font-semibold text-[#526170] dark:text-[#94A3B8] mb-2">
              {t('nav.theme')}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { mode: 'light', label: t('nav.lightMode'), Icon: Sun },
                  { mode: 'dark', label: t('nav.darkMode'), Icon: Moon },
                  { mode: 'system', label: t('nav.systemMode'), Icon: Monitor },
                ] as Array<{ mode: ThemeMode; label: string; Icon: typeof Sun }>
              ).map(({ mode, label, Icon }) => {
                const active = themeMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setThemeMode(mode)}
                    className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#173B57] dark:bg-[#168C83] text-white border-[#173B57] dark:border-[#168C83]'
                        : 'bg-[#F4F7FA] dark:bg-[#1D2D3D] text-[#526170] dark:text-[#CBD5E1] border-[#DCE5EC] dark:border-[#283A4B]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <Link
              to="/file-complaint"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center justify-center px-4 py-2.5 text-sm font-semibold text-white bg-[#173B57] hover:bg-[#168C83] dark:bg-[#168C83] dark:hover:bg-[#12736B] rounded-lg transition-colors"
            >
              {t('nav.fileComplaint')}
            </Link>
            <InstallPWAButton variant="mobile" />
          </div>
        </div>
      )}
    </header>
  );
}
