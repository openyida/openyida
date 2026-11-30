'use strict';

async function compileCss(css, files) {
  const postcss = require('postcss');
  const tailwind = require('tailwindcss');
  const autoprefixer = require('autoprefixer');
  const animate = require('tailwindcss-animate');
  const semantic = name => ({ DEFAULT: 'hsl(var(--' + name + ') / <alpha-value>)',
    foreground: 'hsl(var(--' + name + '-foreground) / <alpha-value>)' });
  const content = Object.entries(files).filter(([name]) => /\.[jt]sx?$/.test(name))
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([name, bytes]) => ({ raw: bytes.toString('utf8'), extension: name.split('.').pop() }));
  const result = await postcss([
    tailwind({ content, corePlugins: { preflight: false }, theme: { extend: { colors: {
      background: 'hsl(var(--background) / <alpha-value>)', foreground: 'hsl(var(--foreground) / <alpha-value>)',
      primary: semantic('primary'), secondary: semantic('secondary'), card: semantic('card'), popover: semantic('popover'),
      accent: semantic('accent'), muted: semantic('muted'), destructive: semantic('destructive'),
      success: 'hsl(var(--success) / <alpha-value>)', warning: 'hsl(var(--warning) / <alpha-value>)',
      border: 'hsl(var(--border) / <alpha-value>)', input: 'hsl(var(--input) / <alpha-value>)',
      ring: 'hsl(var(--ring) / <alpha-value>)',
    }, borderRadius: { lg: 'var(--radius)', md: 'calc(var(--radius) - 2px)', sm: 'calc(var(--radius) - 4px)', ui: 'var(--radius)' },
    } }, plugins: [animate] }),
    autoprefixer({ overrideBrowserslist: ['Chrome >= 90', 'Safari >= 15', 'Firefox >= 90'] }),
  ]).process(css, { from: undefined, map: false });
  return Buffer.from(result.css);
}

module.exports = { compileCss };
