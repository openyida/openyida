'use strict';

const { fail } = require('./files');

function typecheck(files, recipe, lock) {
  const ts = lock.load('typescript');
  const packageDirectory = name => lock.locations[lock.roots[name]];
  const base = '/__code_app__';
  const source = new Map(Object.entries(files).map(([name, bytes]) => [base + '/' + name, bytes.toString('utf8')]));
  source.set(base + '/code-app-css.d.ts', 'declare module "*.css";');
  source.set(base + '/code-app-entry.ts', 'import App from "./' + recipe.entries.main + '";\n' +
    'import type { ComponentType } from "react";\n' +
    'const entry: ComponentType<{ runtime: import("./src/host-contract").CodeAppHostRuntime }> = App;\nexport default entry;');
  // Projects may use their own props types. Only the optional starter contract is referenced when present.
  if (!files['src/host-contract.ts']) {
    source.set(base + '/code-app-entry.ts', 'import App from "./' + recipe.entries.main + '";\n' +
      'import type { ComponentType } from "react";\nconst entry: ComponentType<any> = App;\nexport default entry;');
  }
  const paths = { '@/*': ['src/*'] };
  for (const name of [...lock.imports, '@types/react', '@types/react-dom']) {
    const directory = packageDirectory(name);
    paths[name] = [directory];
    paths[name + '/*'] = [directory + '/*'];
  }
  // React's JS package has no declarations; always use the pinned React 19 declaration packages.
  paths.react = [packageDirectory('@types/react')];
  paths['react/*'] = [packageDirectory('@types/react') + '/*'];
  paths['react-dom'] = [packageDirectory('@types/react-dom')];
  paths['react-dom/*'] = [packageDirectory('@types/react-dom') + '/*'];
  const options = { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX,
    strict: true, noEmit: true, allowJs: true, checkJs: false, skipLibCheck: false,
    esModuleInterop: true, allowImportingTsExtensions: true, resolveJsonModule: true, types: [], baseUrl: base, paths,
    lib: ['lib.es2020.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'] };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  host.getCurrentDirectory = () => base;
  host.readFile = name => source.has(name) ? source.get(name) : readFile(name);
  host.fileExists = name => source.has(name) || fileExists(name);
  const directoryExists = host.directoryExists.bind(host);
  host.directoryExists = name => [...source.keys()].some(file => file.startsWith(name + '/')) || directoryExists(name);
  host.getSourceFile = (name, languageVersion) => {
    const text = host.readFile(name);
    return text === undefined ? undefined : ts.createSourceFile(name, text, languageVersion, true);
  };
  // Check all project TS/TSX, including UI components, rather than only reachable entry files.
  const roots = [...source.keys()].filter(name => /\.(?:[jt]sx?|json)$/.test(name) && !name.endsWith('.json'));
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram(roots, options, host));
  if (diagnostics.length) {
    const message = diagnostics.slice(0, 12).map(diagnostic => {
      const where = diagnostic.file && diagnostic.start !== undefined
        ? diagnostic.file.fileName.replace(base + '/', '').replace(lock.project + '/', '') + ':' +
          (diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1) + ': ' : '';
      return where + ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    }).join('\n');
    fail('CodeApp typecheck failed:\n' + message, 'CODE_APP_TYPECHECK_FAILED');
  }
}

module.exports = { typecheck };
