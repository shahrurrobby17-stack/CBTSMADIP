export interface MobileExamEnvironment {
  isTouchMobile: boolean;
  isAndroid: boolean;
  isIOS: boolean;
  isExamBrowserApp: boolean;
  isAndroidWebView: boolean;
  isInstalledPwa: boolean;
  isRegularMobileBrowser: boolean;
  environmentLabel: string;
}

export const DEFAULT_EXAMBROWSER_DOWNLOAD_URL =
  'https://play.google.com/store/search?q=exambrowser%20cbt&c=apps';

const BUILTIN_EXAMBROWSER_UA_REGEX =
  /;\s*wv\)|exambro|exambrowser|cbtbrowser|cbtclient|cbt[\s_-]?exam|safeexambrowser|seb\/|kioskbrowser|candycbt|exammode/i;

export function detectMobileExamEnvironment(
  customUaTokens?: string
): MobileExamEnvironment {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isTouchMobile: false,
      isAndroid: false,
      isIOS: false,
      isExamBrowserApp: false,
      isAndroidWebView: false,
      isInstalledPwa: false,
      isRegularMobileBrowser: false,
      environmentLabel: 'Desktop',
    };
  }

  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const uaMobile = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  const coarseNoHover =
    Boolean(window.matchMedia?.('(pointer: coarse)').matches) &&
    Boolean(window.matchMedia?.('(hover: none)').matches);
  const hasTouchPoints = (navigator.maxTouchPoints || 0) > 0;
  const isTouchMobile = uaMobile || (coarseNoHover && hasTouchPoints);

  const isAndroidWebView = /;\s*wv\)/i.test(ua);
  const isInstalledPwa =
    Boolean(window.matchMedia?.('(display-mode: fullscreen)').matches) ||
    Boolean(window.matchMedia?.('(display-mode: standalone)').matches) ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
      true;

  // Allow ExamBrowser wrappers that append ?exambro=1 or ?mode=exambrowser
  let hasExamBroSessionFlag = false;
  try {
    const params = new URLSearchParams(window.location.search);
    const paramVal = (
      params.get('exambro') ||
      params.get('exambrowser') ||
      params.get('mode') ||
      ''
    )
      .trim()
      .toLowerCase();
    if (
      paramVal === '1' ||
      paramVal === 'true' ||
      paramVal === 'exambro' ||
      paramVal === 'exambrowser'
    ) {
      sessionStorage.setItem('cbt_exambro_marker', '1');
    }
    hasExamBroSessionFlag =
      sessionStorage.getItem('cbt_exambro_marker') === '1';
  } catch {
    // Ignore storage errors
  }

  const customKeywords = String(customUaTokens || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const uaLower = ua.toLowerCase();
  const isExamBrowserApp =
    customKeywords.length > 0
      ? customKeywords.some((kw) => uaLower.includes(kw))
      : BUILTIN_EXAMBROWSER_UA_REGEX.test(ua) || hasExamBroSessionFlag;

  const isRegularMobileBrowser = isTouchMobile && !isExamBrowserApp;

  const environmentLabel = !isTouchMobile
    ? 'Komputer / Laptop'
    : isExamBrowserApp
    ? 'Aplikasi ExamBrowser'
    : isInstalledPwa
    ? 'Aplikasi CBT (Layar Penuh)'
    : isIOS
    ? 'Browser iOS (Safari/Chrome)'
    : isAndroid
    ? 'Browser Android'
    : 'Browser HP';

  return {
    isTouchMobile,
    isAndroid,
    isIOS,
    isExamBrowserApp,
    isAndroidWebView,
    isInstalledPwa,
    isRegularMobileBrowser,
    environmentLabel,
  };
}

export function getSafeExamBrowserUrl(customUrl?: string): string {
  const trimmed = String(customUrl || '').trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return DEFAULT_EXAMBROWSER_DOWNLOAD_URL;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
