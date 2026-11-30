'use strict';

async function compileCss(css, files) {
  const postcss = require('postcss');
  const tailwind = require('tailwindcss');
  const autoprefixer = require('autoprefixer');
  const content = Object.entries(files).filter(([name]) => /\.[jt]sx?$/.test(name))
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([name, bytes]) => ({ raw: bytes.toString('utf8'), extension: name.split('.').pop() }));
  const result = await postcss([
    tailwind({ content, theme: { extend: { colors: {
      background: 'hsl(var(--background))', foreground: 'hsl(var(--foreground))',
      primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
      border: 'hsl(var(--border))', muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
    } } }, plugins: [] }),
    autoprefixer({ overrideBrowserslist: ['Chrome >= 90', 'Safari >= 15', 'Firefox >= 90'] }),
  ]).process(css, { from: undefined, map: false });
  return Buffer.from(result.css);
}

module.exports = { compileCss };
