// Use the app's current getAppLanguageConfig result. Local Agent translation
// does not activate additional native platform languages or use platform MT.
export function createPageTranslator(messages, config, host = window) {
  const fallback = config?.defaultLanguage || 'zh_CN';
  const enabled = (config?.languageList || [
    { languageTag: 'zh_CN', enabled: true }, { languageTag: 'en_US', enabled: true },
  ]).filter(item => item.enabled === true).map(item => item.languageTag);
  const page = host?.pageConfig || {};
  const requested = page.extLocale || page.locale || host?.locale;
  const locale = enabled.includes(requested) ? requested : fallback;
  const text = (key, values = {}) => {
    const item = messages[key] || {};
    const value = item[locale] || item[fallback] || item.zh_CN || item.en_US || key;
    return String(value).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match);
  };
  return { locale, text };
}

export const PAGE_MESSAGES = {
  welcome: { zh_CN: '欢迎，{name}', en_US: 'Welcome, {name}' },
  empty: { zh_CN: '暂无数据', en_US: 'No data yet' },
};

// In a Canvas component:
// const { text } = createPageTranslator(PAGE_MESSAGES, appLanguageConfig);
// return <h1>{text('welcome', { name: currentUserName })}</h1>;
