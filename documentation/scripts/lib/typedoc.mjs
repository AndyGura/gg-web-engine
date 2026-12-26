// Runs TypeDoc over every package's sources at once and writes its JSON reflection model, which
// scripts/lib/api-model.mjs turns into the data the API pages render.
import { Application, LogLevel } from 'typedoc';
import { PACKAGES, DOCS_ROOT, REPO_ROOT } from './config.mjs';

/**
 * Converts packages/<name>/src/index.ts of every package and returns
 * `{ json, warnings }`: TypeDoc's serialized project and every warning it logged (broken
 * `{@link}`s among them), as plain strings.
 */
export async function runTypedoc({ quiet = false } = {}) {
  const app = await Application.bootstrapWithPlugins({
    entryPoints: PACKAGES.map(p => `${REPO_ROOT}/packages/${p.name}/src/index.ts`),
    tsconfig: `${DOCS_ROOT}/typedoc.tsconfig.json`,
    // private members are kept so an undocumented accessor can fall back to its backing field's
    // comment; the model drops them afterwards
    excludePrivate: false,
    excludeProtected: false,
    excludeInternal: true,
    excludeExternals: false,
    skipErrorChecking: true,
    // the site has its own home page; TypeDoc reading the README only warns about its links
    readme: 'none',
    validation: { invalidLink: true, notExported: false, notDocumented: false },
    logLevel: quiet ? LogLevel.Error : LogLevel.Warn,
    sort: ['kind', 'instance-first', 'alphabetical-ignoring-documents'],
  });
  const warnings = [];
  for (const method of ['warn', 'validationWarning']) {
    const original = app.logger[method].bind(app.logger);
    app.logger[method] = (text, ...rest) => {
      const node = rest[0];
      const file = node?.getSourceFile?.()?.fileName ?? rest[1]?.fileName;
      warnings.push(file ? `${file.replace(/^.*?(packages\/)/, '$1')}: ${text}` : String(text));
      return quiet ? undefined : original(text, ...rest);
    };
  }
  const project = await app.convert();
  if (!project) {
    throw new Error('TypeDoc failed to convert the packages; see the errors above');
  }
  app.validate(project);
  const json = app.serializer.projectToObject(project, process.cwd());
  return { json, warnings: [...new Set(warnings)] };
}
