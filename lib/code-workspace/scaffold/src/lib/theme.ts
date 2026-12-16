/** Color values are normalized to HSL channels, shared by Tailwind and feedback UI. */
export type UiColorTokens = Readonly<Record<string, string>>;

export function toHslChannels(color: string): string {
  let value = color.trim();
  if (value.startsWith('#')) {
    let hex = value.slice(1);
    if (hex.length === 3) hex = [...hex].map(char => char + char).join('');
    if (hex.length !== 6 || [...hex.toLowerCase()].some(char => !'0123456789abcdef'.includes(char)))
      throw new Error('主题颜色须使用三位或六位 HEX');
    const [r, g, b] = [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
    const lightness = (max + min) / 2;
    const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
    const hue = delta === 0 ? 0 : max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    return `${Math.round((hue * 60 + 360) % 360)} ${+(saturation * 100).toFixed(2)}% ${+(lightness * 100).toFixed(2)}%`;
  }
  if (value.startsWith('hsl(') && value.endsWith(')')) value = value.slice(4, -1);
  const parts = value.split(',').join(' ').trim().split(/\s+/);
  if (parts.length !== 3 || !Number.isFinite(Number(parts[0])) ||
      parts.slice(1).some(part => !part.endsWith('%') || !Number.isFinite(Number(part.slice(0, -1))) || Number(part.slice(0, -1)) < 0 || Number(part.slice(0, -1)) > 100))
    throw new Error('主题颜色须使用 HEX、HSL 或 HSL 通道值');
  return parts.join(' ');
}

/** Map the selected yida-design palette, rather than mixing HEX/OKLCH into hsl(var()). */
export function fromDesignPalette(palette: {
  primary: string; background: string; surface: string; text: string; muted: string; border: string;
}): UiColorTokens {
  return Object.fromEntries(Object.entries({ primary: palette.primary, ring: palette.primary,
    background: palette.background, card: palette.surface, popover: palette.surface,
    foreground: palette.text, 'card-foreground': palette.text, 'popover-foreground': palette.text,
    'muted-foreground': palette.muted, border: palette.border, input: palette.border,
  }).map(([name, value]) => [name, toHslChannels(value)]));
}

/** Selected yida-design color contract only. Pass resolved values, not its global CSS or RenderEngine rules. */
export function fromYidaThemeVariables(variables: Readonly<Record<string, string>>): UiColorTokens {
  function read(name: string) {
    if (!variables[name]) throw new Error('选定主题缺少颜色：' + name);
    return variables[name];
  }
  const palette = fromDesignPalette({ primary: read('--color-brand1-6'),
    background: read('--pod-page-bg-color'), surface: read('--pod-card-bg-color'),
    text: read('--color-text1-4'), muted: read('--color-text1-3'), border: read('--color-line1-1') });
  return { ...palette, 'primary-foreground': toHslChannels(read('--color-text1-5')),
    muted: toHslChannels(read('--color-fill1-1')), secondary: toHslChannels(read('--color-fill1-1')),
    'secondary-foreground': palette.foreground, accent: toHslChannels(read('--color-fill1-1')),
    'accent-foreground': palette.foreground };
}
