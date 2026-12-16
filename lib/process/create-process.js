#!/usr/bin/env node
/**
 * create-process.js - 宜搭流程表单一体化创建命令
 *
 * 新建流程表单，或将指定普通表单转换后配置流程。
 *
 * 用法 1（直接创建流程表单）：
 *   openyida create-process <appType> <formTitle> <fieldsJsonFile> <processDefinitionFile>
 *
 * 用法 2（复用已有表单）：
 *   openyida create-process <appType> --formUuid <formUuid> <processDefinitionFile>
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { CliError } = require('../core/cli-error');
const { createAuthRef, isAuthRefReady } = require('../core/yida-client');
const { t } = require('../core/i18n');
const { warn } = require('../core/chalk');
const { createFormForProcess } = require('../app/create-form');
const { createStageTracker, summarizeRemoteResult } = require('./process-diagnostics');
const { buildProcessAndViewJson } = require('./services/process-compiler');
const { preflightNewFormReferences } = require('./services/process-form-fields');

function createSeedProcessDefinition() {
  return { nodes: [{ type: 'approval', name: '本人审批', approver: 'originator' }] };
}

// ── 参数解析 ─────────────────────────────────────────

function parseArgs(args) {
  const positional = [];
  let existingFormUuid = null;
  let replace = false;
  let seedTemplate = false;
  const invalid = (argument, reason, extra = {}) => {
    throw new CliError([t('create_process.invalid_argument', argument), t('create_process.usage'), t('create_process.usage2')].join('\n'), {
      code: 'CREATE_PROCESS_INVALID_ARGUMENTS', details: { argument, reason, ...extra },
    });
  };
  const directArgs = args || [];
  for (let index = 0; index < directArgs.length; index++) {
    const value = directArgs[index];
    if (value === '--replace') {
      if (replace) {invalid(value, 'duplicate_option');}
      replace = true;
    } else if (value === '--seed-template') {
      if (seedTemplate) {invalid(value, 'duplicate_option');}
      seedTemplate = true;
    } else if (value === '--formUuid') {
      if (existingFormUuid !== null) {invalid(value, 'duplicate_option');}
      const next = directArgs[++index];
      if (!next?.trim() || next.startsWith('-')) {invalid(value, 'missing_value');}
      existingFormUuid = next;
    } else if (value === '--json') {
      // Results already use JSON; accept the shared CLI output flag.
    } else if (value.startsWith('-')) {
      invalid(value, 'unknown_option', value === '--form-uuid' ? { suggestion: '--formUuid' } : {});
    } else {
      positional.push(value);
    }
  }
  const fields = existingFormUuid === null
    ? ['appType', 'formTitle', 'fieldsJsonFile']
    : ['appType'];
  if (!seedTemplate) {fields.push('processDefinitionFile');}
  if (positional.length > fields.length) {invalid(positional[fields.length], 'unexpected_argument');}
  for (let index = 0; index < fields.length; index++) {
    if (!positional[index]?.trim()) {invalid(fields[index], 'missing_value');}
  }
  return {
    appType: positional[0],
    formTitle: existingFormUuid === null ? positional[1] : null,
    fieldsJsonFile: existingFormUuid === null ? positional[2] : null,
    processDefinitionFile: seedTemplate ? null : positional[fields.length - 1],
    existingFormUuid,
    replace,
    ...(seedTemplate ? { seedTemplate } : {}),
  };
}

function quoteCommandArgument(value, shell) {
  const text = String(value);
  const safePattern = shell === 'powershell'
    ? /^[a-zA-Z0-9_./:\\-]+$/
    : /^[a-zA-Z0-9_./:-]+$/;
  if (safePattern.test(text)) {
    return text;
  }
  if (shell === 'powershell') {
    return "'" + text.replace(/'/g, "''") + "'";
  }
  return "'" + text.replace(/'/g, "'\"'\"'") + "'";
}

function buildRetryCommand({ appType, formUuid, processDefinitionFile, replace, seedTemplate, platform = process.platform }) {
  const shell = platform === 'win32' ? 'powershell' : 'posix';
  return ['openyida', 'create-process', appType, '--formUuid', formUuid,
    seedTemplate ? '--seed-template' : processDefinitionFile, ...(replace ? ['--replace'] : [])]
    .map(value => quoteCommandArgument(value, shell))
    .join(' ');
}

// ── 主流程 ───────────────────────────────────────────

async function run(args) {
  const parsed = parseArgs(args);
  const appType = parsed.appType;
  const formTitle = parsed.formTitle;
  const existingFormUuid = parsed.existingFormUuid;
  const useExistingForm = !!existingFormUuid;
  const fieldsJsonFile = parsed.fieldsJsonFile ? path.resolve(parsed.fieldsJsonFile) : null;
  const processDefinitionFile = parsed.seedTemplate ? null : path.resolve(parsed.processDefinitionFile);
  const replace = parsed.replace;
  const stageTracker = createStageTracker();
  let formUuid;
  // Reuse does not read form metadata; unknown is not an empty form.
  let fieldCount = null;
  let processCode = null;
  let createdProcess;
  let fields;
  let defaultView;

  function context(extra) {
    return Object.assign({
      appType,
      formUuid: formUuid || existingFormUuid || null,
      processDefinitionFile,
    }, extra || {});
  }

  function recoveryRetryCommand() {
    return buildRetryCommand({
      appType,
      formUuid,
      processDefinitionFile,
      replace,
      seedTemplate: parsed.seedTemplate,
    });
  }

  function isTerminalSafetyError(error) {
    return !!(error && [
      'NON_IDEMPOTENT_RESULT_UNKNOWN',
      'PUBLISHED_UNVERIFIED',
    ].includes(error.code));
  }

  function terminalSafetyNextStep() {
    return t('process_diagnostics.unknown_result');
  }

  function buildConfigureFailureDetails(configError) {
    const terminalSafetyError = isTerminalSafetyError(configError);
    const retryCommand = terminalSafetyError ? null : recoveryRetryCommand();
    const recovery = {
      action: 'inspect_existing_form',
      appType,
      formUuid,
      processDefinitionFile,
      doNotCreateNewForm: true,
      noWriteRetry: terminalSafetyError,
      instruction: t('create_process.preserve_existing_form'),
    };
    const failureContext = { processCode };
    if (retryCommand) {
      failureContext.retryCommand = retryCommand;
    }
    const outerDetails = stageTracker.failure('configure_process', {
      context: context(failureContext),
      cause: configError,
      nextStep: terminalSafetyError ? terminalSafetyNextStep() : undefined,
    });
    outerDetails.recovery = recovery;
    if (defaultView) { outerDetails.defaultView = defaultView; }
    const innerDetails = configError && configError.isCliError && configError.details && configError.details.stage
      ? configError.details
      : null;
    if (!innerDetails) {
      return terminalSafetyError
        ? Object.assign({}, outerDetails, { noWriteRetry: true })
        : outerDetails;
    }
    const configureProcess = {
      code: configError.code || 'CREATE_PROCESS_CONFIGURE_FAILED',
      stage: innerDetails.stage,
      completedStages: Array.isArray(innerDetails.completedStages)
        ? innerDetails.completedStages.slice()
        : [],
    };
    const nextStep = terminalSafetyError
      ? terminalSafetyNextStep()
      : innerDetails.nextStep;
    if (nextStep) {
      configureProcess.nextStep = nextStep;
    }
    return Object.assign({}, outerDetails, {
      stage: innerDetails.stage,
      nextStep: nextStep || outerDetails.nextStep,
      createProcessStage: 'configure_process',
      noWriteRetry: terminalSafetyError,
      configureProcess,
    });
  }

  warn('═'.repeat(60));
  warn('  🔧 ' + t('create_process.title'));
  warn('═'.repeat(60));
  warn('  ' + t('create_process.app_id') + ':     ' + appType);
  if (useExistingForm) {
    warn('  ' + t('create_process.mode') + ':        ' + t('create_process.reuse_form'));
    warn('  formUuid:    ' + existingFormUuid);
  } else {
    warn('  ' + t('create_process.mode') + ':        ' + t('create_process.new_form'));
    warn('  ' + t('create_process.form_title') + ':    ' + formTitle);
    warn('  ' + t('create_process.fields_file') + ':    ' + fieldsJsonFile);
  }
  warn('  ' + t('create_process.process_def') + ':    ' + (processDefinitionFile || '--seed-template'));
  warn('');

  // 验证文件存在
  if (!useExistingForm && fieldsJsonFile && !fs.existsSync(fieldsJsonFile)) {
    warn('  ❌ ' + t('create_process.fields_not_found') + ': ' + fieldsJsonFile);
    throw new CliError(t('create_process.fields_not_found') + ': ' + fieldsJsonFile, {
      code: 'CREATE_PROCESS_FIELDS_NOT_FOUND',
      details: stageTracker.failure('validate_inputs', {
        context: context({ fieldsJsonFile }),
      }),
    });
  }
  if (!parsed.seedTemplate && !fs.existsSync(processDefinitionFile)) {
    warn('  ❌ ' + t('create_process.process_def_not_found') + ': ' + processDefinitionFile);
    throw new CliError(t('create_process.process_def_not_found') + ': ' + processDefinitionFile, {
      code: 'CREATE_PROCESS_DEFINITION_NOT_FOUND',
      details: stageTracker.failure('validate_inputs', {
        context: context(),
      }),
    });
  }

  // 在创建表单或转换表单前完成流程定义的纯本地编译，避免后续必然失败仍先产生副作用。
  try {
    const processDefinition = parsed.seedTemplate ? createSeedProcessDefinition()
      : JSON.parse(fs.readFileSync(processDefinitionFile, 'utf8'));
    buildProcessAndViewJson(
      useExistingForm ? processDefinition : preflightNewFormReferences(processDefinition, fieldsJsonFile, formTitle),
      '__OPENYIDA_PENDING_PROCESS_CODE__',
      existingFormUuid || '__OPENYIDA_PENDING_FORM_UUID__',
      'https://openyida.invalid',
      appType,
      { onWarning: warn }
    );
  } catch (error) {
    if (error && error.code) {
      throw error;
    }
    throw new CliError(t('create_process.process_def_not_found') + ': ' + error.message, {
      code: 'CREATE_PROCESS_DEFINITION_INVALID',
      details: stageTracker.failure('validate_inputs', {
        context: context(),
        cause: error,
      }),
    });
  }
  stageTracker.complete('validate_inputs');

  // Step 0: 读取登录态
  warn('🔑 Step 0: ' + t('create_process.loading_auth') + '...');
  const authRef = createAuthRef();
  if (!isAuthRefReady(authRef)) {
    throw new CliError(t('create_process.login_required'), {
      code: 'NEED_LOGIN',
      details: stageTracker.failure('load_auth', {
        context: context(),
      }),
    });
  }
  warn('  ✅ ' + t('create_process.auth_loaded') + ', baseUrl: ' + authRef.baseUrl);
  stageTracker.complete('load_auth');

  // Step 1: 创建或复用表单
  if (useExistingForm) {
    warn('\n📋 Step 1: ' + t('create_process.reusing_form') + '...');
    formUuid = existingFormUuid;
    warn('  ✅ ' + t('create_process.using_form') + ': ' + formUuid);
    stageTracker.complete('reuse_form');
  } else {
    warn('\n📋 Step 1: ' + t('create_process.creating_form') + '...');
    try {
      const createFormResult = await createFormForProcess(authRef, {
        appType,
        formTitle,
        fieldsJsonFile,
      });

      if (!createFormResult || !createFormResult.success || !createFormResult.formUuid) {
        warn('  ❌ ' + t('create_process.create_form_failed') + ': ' + JSON.stringify(summarizeRemoteResult(createFormResult)));
        throw new CliError(t('create_process.create_form_failed'), {
          code: 'CREATE_PROCESS_CREATE_FORM_FAILED',
          details: stageTracker.failure('create_form', {
            context: context({ formTitle, fieldsJsonFile }),
            cause: createFormResult,
          }),
        });
      }

      formUuid = createFormResult.formUuid;
      const receipt = createFormResult.createResult?.content;
      createdProcess = { processCode: receipt?.processCode, processId: receipt?.processId };
      fieldCount = createFormResult.fieldCount ?? null;
      fields = createFormResult.fields;
      defaultView = createFormResult.defaultView;
      warn('  ✅ ' + t('create_process.form_created') + ': ' + formUuid);
      stageTracker.complete('create_form');
    } catch (createError) {
      warn('  ❌ ' + t('create_process.create_form_failed') + ': ' + createError.message);
      if (createError.stderr) {
        warn('  ' + createError.stderr.substring(0, 1000));
      }
      if (createError && createError.isCliError && createError.details && createError.details.stage) {
        throw createError;
      }
      throw new CliError(t('create_process.create_form_failed') + ': ' + createError.message, {
        code: 'CREATE_PROCESS_CREATE_FORM_FAILED',
        details: stageTracker.failure('create_form', {
          context: context({ formTitle, fieldsJsonFile }),
          cause: createError,
        }),
      });
    }
  }

  // Step 2: 核验流程绑定，配置并发布。转换只适用于复用的普通表单。
  warn('\n⚙️  Step 2: ' + t('create_process.configuring_process') + '...');
  let configureResult;
  try {
    const { run: runConfigureProcess } = require('./configure-process');
    const configureArgs = [appType, formUuid, ...(processDefinitionFile ? [processDefinitionFile] : [])];
    if (replace) {
      configureArgs.push('--replace');
    }
    configureResult = await runConfigureProcess(
      configureArgs,
      {
        suppressOutput: true,
        ...(createdProcess ? { createdProcess } : {}),
        ...(parsed.seedTemplate ? { processDefinition: createSeedProcessDefinition() } : {}),
      }
    );
    stageTracker.complete('configure_process');
  } catch (configError) {
    const failureDetails = buildConfigureFailureDetails(configError);
    const terminalSafetyError = isTerminalSafetyError(configError);
    warn('  ❌ ' + t('create_process.configure_failed') + ': ' + configError.message);
    if (!terminalSafetyError) {
      // 仅对已知、可安全重试的配置失败提供复用表单命令。
      warn('');
      warn('  💡 ' + t('create_process.retry_hint'));
      warn('     ' + recoveryRetryCommand());
      warn('');
    }
    const failureOutput = {
      success: false,
      errorCode: configError.code || 'CREATE_PROCESS_CONFIGURE_FAILED',
      formUuid: formUuid,
      formMode: useExistingForm ? 'reuse' : 'create',
      formTitle: formTitle,
      appType: appType,
      fieldCount: fieldCount,
      error: t('create_process.configure_failed') + ': ' + configError.message,
      stage: failureDetails.stage,
      completedStages: failureDetails.completedStages,
      nextStep: failureDetails.nextStep,
      configureProcess: failureDetails.configureProcess,
      recovery: failureDetails.recovery,
      ...(defaultView ? { defaultView } : {}),
      noWriteRetry: terminalSafetyError,
    };
    if (!terminalSafetyError && failureDetails.context && failureDetails.context.retryCommand) {
      failureOutput.retryCommand = failureDetails.context.retryCommand;
    }
    console.log(JSON.stringify(failureOutput));
    throw new CliError(t('create_process.configure_failed') + ': ' + configError.message, {
      code: terminalSafetyError
        ? configError.code
        : 'CREATE_PROCESS_CONFIGURE_FAILED',
      details: failureDetails,
    });
  }
  processCode = configureResult.processCode;

  // 输出最终结果
  const finalResult = {
    success: true,
    formUuid: formUuid,
    formMode: useExistingForm ? 'reuse' : 'create',
    formTitle: formTitle,
    appType: appType,
    fieldCount: fieldCount,
    ...(fields ? { fields } : {}),
    ...(defaultView ? { defaultView } : {}),
    processCode: processCode,
    processId: configureResult.processId,
    processVersion: configureResult.processVersion,
    verificationLevel: configureResult.verificationLevel,
    platformViewVerified: configureResult.platformViewVerified,
    url: authRef.baseUrl + '/' + appType + '/workbench/' + formUuid,
  };

  warn('\n' + '═'.repeat(60));
  warn('  🎉 ' + t('create_process.done'));
  warn('  formUuid:       ' + formUuid);
  warn('  processCode:    ' + processCode);
  warn('  ' + t('create_process.url') + ':       ' + finalResult.url);
  warn('═'.repeat(60));

  console.log(JSON.stringify(finalResult));
  return finalResult;
}

module.exports = {
  run,
  parseArgs,
  buildRetryCommand,
};
