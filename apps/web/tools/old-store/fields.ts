// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every field a release's store can hold**, from that release's own types, so
 * that no one has to remember a list of them (#5171). `make.sh` runs it in the
 * release's checkout:
 *
 *   node apps/web/tools/old-store/fields.ts
 *
 * It asks the TypeScript compiler what `content.ts`'s `readStore` answers there,
 * follows it to its ends, and adds the paths to `device.json` as `fields`:
 * `ridePages[].laps[].averagePower`. A field of any member of a union is listed.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import ts from 'typescript';

const HERE = import.meta.dirname;
const WEB = join(HERE, '..', '..');

/** Kept whole: what is inside them is not a field of the store's. */
const WHOLE: ReadonlySet<string> = new Set(['Uint8Array', 'Blob', 'CryptoKey']);

const config = ts.getParsedCommandLineOfConfigFile(join(WEB, 'tsconfig.json'), undefined, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
    throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
  },
});
const content = join(HERE, 'content.ts');
const program = ts.createProgram([content], config?.options ?? {});
const checker = program.getTypeChecker();
const source = program.getSourceFile(content);
const errors = program.getSemanticDiagnostics(source);
if (source === undefined || errors.length > 0) {
  // With an error in it a field's type can be `any`, which has no fields to list.
  throw new Error(
    `content.ts does not compile against this release:\n${ts.formatDiagnostics(errors, {
      getCanonicalFileName: (name) => name,
      getCurrentDirectory: () => WEB,
      getNewLine: () => '\n',
    })}`,
  );
}

const fields = new Set<string>();

function follow(type: ts.Type, path: string, depth: number): void {
  if (depth > 30) throw new Error(`${path} has no end`);
  if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) {
    throw new Error(`${path} has a type that says nothing of what is in it`);
  }
  if (type.isUnion()) {
    for (const member of type.types) follow(member, path, depth + 1);
    return;
  }
  // A quantity is a number with a brand: an intersection, and still one value.
  const value = ts.TypeFlags.Object;
  if (type.isIntersection() && type.types.some((each) => !(each.flags & value))) return;
  if (!type.isIntersection() && !(type.flags & value)) return;
  if (checker.isArrayType(type) || checker.isTupleType(type)) {
    for (const element of checker.getTypeArguments(type as ts.TypeReference)) {
      follow(element, `${path}[]`, depth + 1);
    }
    return;
  }
  if (WHOLE.has(type.symbol?.name ?? '')) return;
  for (const property of checker.getPropertiesOfType(type)) {
    const inner = path === '' ? property.name : `${path}.${property.name}`;
    fields.add(inner);
    follow(checker.getTypeOfSymbol(property), inner, depth + 1);
  }
}

const module = checker.getSymbolAtLocation(source);
const read = module && checker.getExportsOfModule(module).find((each) => each.name === 'readStore');
const answer = read && checker.getTypeOfSymbol(read).getCallSignatures()[0]?.getReturnType();
const awaited = answer && checker.getAwaitedType(answer);
if (awaited === undefined) throw new Error('content.ts has no readStore to ask about');
follow(awaited, '', 0);

const file = join(HERE, 'device.json');
const device = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
writeFileSync(file, `${JSON.stringify({ ...device, fields: [...fields].sort() })}\n`);
