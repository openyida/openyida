'use strict';

module.exports = function createRunner(api) {
  const {
    USAGE, getAuthRef, getLanguageConfig, buildLanguageConfig, updateLanguageConfig, printJson,
    SYSTEM_LANGUAGES, listExtendLanguages, getOverview, queryI18nItems, upsertI18nItem, batchUpsertI18nItems,
    deleteI18nItem, translateText, unique, splitList, normalizeLanguageTag, upgradeAppI18n, parseCliOptions,
    fail, getI18nItem, bindI18nKeys,
  } = api;

  async function runOverview(appType) {
    printJson(await getOverview(appType));
  }

  async function runConfig(action, appType, options) {
    if (!['get', 'set'].includes(action)) { fail('Invalid config action'); }
    const authRef = getAuthRef();
    if (action === 'set') {
      const currentConfig = await getLanguageConfig(appType, authRef);
      const nextConfig = buildLanguageConfig(currentConfig, {
        defaultLanguage: options.default || options.default_language,
        languages: options.languages || options.language_list,
        enable: options.enable, disable: options.disable,
      });
      printJson(await updateLanguageConfig(appType, nextConfig, authRef));
      return;
    }
    printJson({
      success: true,
      appType,
      config: await getLanguageConfig(appType, authRef),
    });
  }

  async function runLanguages(appType, options) {
    const payload = {
      success: true,
      appType,
      system: Object.values(SYSTEM_LANGUAGES),
    };
    if (options.extend) {
      payload.extend = await listExtendLanguages(appType);
    }
    printJson(payload);
  }

  async function runList(appType, options) {
    printJson({
      success: true,
      appType,
      items: await queryI18nItems(appType, {
        keyword: options.keyword,
        page: options.page,
        size: options.size,
        formUuid: options.form_uuid || options.formUuid,
        targetType: options.target_type || options.targetType,
        languageTag: options.language_tag, catalog2: options.catalog2, catalog3: options.catalog3,
        textFormat: options.text_format,
      }),
    });
  }

  async function runUpsert(appType, i18nKey, options) {
    printJson(await upsertI18nItem(appType, {
      ...options,
      i18nKey,
      textFormat: options.text_format || options.textFormat || options.format,
      targetType: options.target_type || options.targetType,
      formUuid: options.bind || options.form_uuid || options.formUuid,
    }));
  }

  async function runBatchUpsert(appType, options) {
    const filePath = options.file;
    if (!filePath) {
      fail('缺少 --file <items.json>');
    }
    const fs = require('fs');
    const payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const items = Array.isArray(payload) ? payload : payload.items;
    printJson(await batchUpsertI18nItems(appType, items));
  }

  async function runDelete(appType, i18nKey, options) {
    if (!options.confirm) {
      throw new Error('删除多语言词条需要显式传入 --confirm');
    }
    printJson(await deleteI18nItem(appType, i18nKey));
  }

  async function runTranslate(appType, options) {
    printJson(await translateText(appType, {
      text: options.text,
      source: options.source || options.source_language,
      targets: options.targets || options.target_language_list,
      textFormat: options.text_format || options.format,
    }));
  }

  async function runTranslateAll(appType, options) {
    if (!options.confirm) {
      throw new Error('一键翻译会批量写入目标语言文案，需要显式传入 --confirm');
    }
    const targets = unique(splitList(options.targets || options.target_language_list)).map(normalizeLanguageTag);
    if (targets.length === 0) {
      throw new Error('缺少目标语言，请提供 --targets');
    }
    const authRef = getAuthRef();
    const results = [];
    for (const target of targets) {
      results.push(await require('./translation-task').submit(appType, target, options, api, authRef));
    }
    if (results.some(result => !result.success)) {
      throw require('./contract').problem('I18N_TRANSLATION_INCOMPLETE', { appType, results }, 'task_failed');
    }
    printJson({ success: true, appType, results });
  }

  async function runUpgrade(appType, options) {
    if (!options.confirm) {
      throw new Error('升级应用多语言配置需要显式传入 --confirm');
    }
    printJson(await upgradeAppI18n(appType));
  }

  async function run(args = []) {
    if (args.includes('--help') || args.includes('-h')) {
      console.log(USAGE);
      return;
    }

    const parsed = parseCliOptions(args);
    const subcommand = parsed.positionals[0] || 'overview';
    const options = parsed.options;

    switch (subcommand) {
      case 'source-scan':
      case 'source-apply':
        if (!parsed.positionals[1]) { fail('Missing appType'); }
        printJson(await require('./source-workflow').run(subcommand, parsed.positionals[1], options, api));
        break;
      case 'scan':
      case 'apply':
      case 'migrate':
        if (!parsed.positionals[1]) { fail('Missing appType'); }
        printJson(await require('./page-workflow').run(subcommand, parsed.positionals[1], options, api));
        break;
      case 'status':
        if (!parsed.positionals[1]) { fail('Missing appType'); }
        printJson(await require('./translation-task').status(parsed.positionals[1], options, api));
        break;
      case 'overview':
      case 'check':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runOverview(parsed.positionals[1]);
        break;
      case 'config': {
        const action = parsed.positionals[1] && !parsed.positionals[1].startsWith('APP_')
          ? parsed.positionals[1]
          : 'get';
        const appType = action === 'get' && parsed.positionals[1] && parsed.positionals[1].startsWith('APP_')
          ? parsed.positionals[1]
          : parsed.positionals[2];
        if (!appType) { fail('缺少 appType'); }
        await runConfig(action, appType, options);
        break;
      }
      case 'languages':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runLanguages(parsed.positionals[1], options);
        break;
      case 'list':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runList(parsed.positionals[1], options);
        break;
      case 'get':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        printJson({ success: true, appType: parsed.positionals[1], item: await getI18nItem(parsed.positionals[1], parsed.positionals[2]) });
        break;
      case 'upsert':
      case 'set':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runUpsert(parsed.positionals[1], parsed.positionals[2], options);
        break;
      case 'batch-upsert':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runBatchUpsert(parsed.positionals[1], options);
        break;
      case 'bind':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        printJson(await bindI18nKeys(parsed.positionals[1], {
          formUuid: options.bind || options.form_uuid || options.formUuid || parsed.positionals[2],
          targetType: options.target_type || options.targetType,
          catalog2: options.catalog2,
          i18nKeys: splitList(options.keys || options.i18n_keys || options.i18nKeyList),
        }));
        break;
      case 'delete':
      case 'remove':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runDelete(parsed.positionals[1], parsed.positionals[2], options);
        break;
      case 'translate':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runTranslate(parsed.positionals[1], options);
        break;
      case 'translate-all':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runTranslateAll(parsed.positionals[1], options);
        break;
      case 'upgrade':
        if (!parsed.positionals[1]) { fail('缺少 appType'); }
        await runUpgrade(parsed.positionals[1], options);
        break;
      default:
        fail(`未知 i18n 子命令：${subcommand}`);
    }
  }


  return { run };
};
