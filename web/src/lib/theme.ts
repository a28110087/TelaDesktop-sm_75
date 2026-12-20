/**
 * Theme runtime shared by the shell, the appearance settings and the
 * pre-paint bootstrap script. The server's `ui.theme` is canonical; the
 * localStorage entry is only a first-paint cache so the window does not flash
 * the wrong skin before `/api/bootstrap` returns.
 */
export type Theme = "dark" | "light";

export const THEME_CACHE_KEY = "tela-theme";

export interface ThemeOption {
  id: Theme;
  name: string;
  subtitle: string;
  description: string;
}

export const THEME_OPTIONS: readonly ThemeOption[] = [
  {
    id: "dark",
    name: "夜幕",
    subtitle: "深色 · 电影感工作台",
    description: "低亮度深蓝黑底与琥珀高光，适合夜间和沉浸式创作。",
  },
  {
    id: "light",
    name: "晨曦",
    subtitle: "浅色 · 暖纸工作台",
    description: "暖纸白底与深墨文字，降低长时间编辑时的视觉压力。",
  },
];

export interface ThemePaletteEntry {
  token: string;
  label: string;
  value: string;
}

/** Mirrors the semantic tokens in styles.css; used only by the palette card. */
export const THEME_PALETTES: Record<Theme, readonly ThemePaletteEntry[]> = {
  dark: [
    { token: "bg", label: "应用底色", value: "#0B0E14" },
    { token: "surface-1", label: "面板", value: "#11151D" },
    { token: "surface-2", label: "卡片", value: "#161B24" },
    { token: "accent", label: "主操作", value: "#F0B45E" },
    { token: "success", label: "成功", value: "#3FB950" },
    { token: "danger", label: "错误", value: "#F85149" },
    { token: "focus", label: "焦点", value: "#7FA6FF" },
    { token: "muted", label: "次要文本", value: "#9AA6B8" },
  ],
  light: [
    { token: "bg", label: "应用底色", value: "#F3EFE6" },
    { token: "surface-1", label: "面板", value: "#FFFDF8" },
    { token: "surface-2", label: "卡片", value: "#F7F3EA" },
    { token: "accent", label: "主操作", value: "#955700" },
    { token: "success", label: "成功", value: "#18713A" },
    { token: "danger", label: "错误", value: "#C22A1E" },
    { token: "focus", label: "焦点", value: "#1D4ED8" },
    { token: "muted", label: "次要文本", value: "#59616E" },
  ],
};

export function normalizeTheme(value: unknown): Theme {
  return String(value ?? "").trim().toLowerCase() === "light" ? "light" : "dark";
}

export function otherTheme(theme: Theme): Theme {
  return theme === "dark" ? "light" : "dark";
}

export function themeName(theme: Theme): string {
  return THEME_OPTIONS.find((option) => option.id === theme)?.name ?? "夜幕";
}

export function readCachedTheme(): Theme {
  try {
    return normalizeTheme(window.localStorage.getItem(THEME_CACHE_KEY));
  } catch {
    return "dark";
  }
}

export function cacheTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_CACHE_KEY, theme);
  } catch {
    // Storage can be unavailable in hardened WebView profiles; the server
    // setting still persists the choice, only the no-flash hint is lost.
  }
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "light" ? "#f3efe6" : "#0b0e14");
}
