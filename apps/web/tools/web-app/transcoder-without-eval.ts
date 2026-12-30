// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The Basis transcoder, with no code made out of text** — #5059, ADR 0123 D-4.
 *
 * `basis_transcoder.js` builds each function the realistic world's texture
 * worker calls with `new Function(…)`, in two places. A policy that allowed it
 * would need `'unsafe-eval'`, which allows it to every script on the page; the
 * owner admitted that for the demo page only (#1683). The browser copy holds a
 * rider's rides, so the two places are rewritten instead, as closures that do
 * exactly what the text they replace does.
 *
 * ⚠️ **Only the browser copy's file** (`web-app-build.ts`). The apps, the demo
 * and an instance's build ship the transcoder three vendors, byte for byte.
 *
 * ⚠️ **An exact match or no build.** Each place is found by its whole text, so
 * a three whose transcoder spells it otherwise stops the build here instead of
 * shipping a file the policy blocks. `transcoder-without-eval.test.ts` runs
 * both files over a committed texture, this one in a context where making code
 * from text throws, and compares every byte that comes out.
 *
 * The file is Binomial's, Apache-2.0, whose section 4(b) asks a modified file
 * to say so prominently: {@link MODIFIED_NOTICE}.
 */

export const MODIFIED_NOTICE =
  '/* Modified by On Your Left: the two places that made a function from text ' +
  '(createJsInvoker’s and __emval_get_method_caller’s) are closures here, so that the file ' +
  'runs under a Content-Security-Policy without unsafe-eval. Basis Universal, Apache-2.0. */\n';

/** `craftInvokerFunction`'s: the wrapper around one bound C++ function. */
const INVOKER =
  'let[args,invokerFnBody]=createJsInvoker(argTypes,isClassMethodFunc,returns,isAsync);' +
  'args.push(invokerFnBody);var invokerFn=newFunc(Function,args)(...closureArgs);';

/** What the text `createJsInvoker` writes does, line for line. */
const INVOKER_CLOSURE =
  'var invokerFn=function(...given){' +
  'if(given.length!==argCount-2){throwBindingError("function "+humanName+" called with "+' +
  'given.length+" arguments, expected "+(argCount-2))}' +
  'var destructors=needsDestructorStack?[]:null;' +
  'var wired=[];' +
  'if(isClassMethodFunc){wired.push(argTypes[1]["toWireType"](destructors,this))}' +
  'for(var at=0;at<argCount-2;++at){' +
  'wired.push(argTypes[at+2]["toWireType"](destructors,given[at]))}' +
  'var rv=cppInvokerFunc(cppTargetFunc,...wired);' +
  'if(needsDestructorStack){runDestructors(destructors)}else{' +
  'for(var at=isClassMethodFunc?1:2;at<argTypes.length;++at){' +
  'if(argTypes[at].destructorFunction!==null){' +
  'argTypes[at].destructorFunction(wired[isClassMethodFunc?at-1:at-2])}}}' +
  'if(returns){return argTypes[0]["fromWireType"](rv)}};';

/** `__emval_get_method_caller`'s: a call out of C++ to a JavaScript function. */
const CALLER_START = 'var functionBody=`return function (obj, func, destructorsRef, args) {\\n`;';
const CALLER_END = 'var invokerFunction=newFunc(Function,params)(...args);';

const CALLER_CLOSURE =
  'var invokerFunction=function(obj,func,destructorsRef,args){' +
  'var list=kind===0?[obj]:[];var offset=0;' +
  'for(var at=0;at<argCount;++at){' +
  'list.push(types[at].readValueFromPointer(args+offset));offset+=types[at]["argPackAdvance"]}' +
  'var rv=kind===1?new func(...list):func.call(...list);' +
  'if(!retType.isVoid){return emval_returnValue(retType,destructorsRef,rv)}};';

/** The index `text` is at in `code`, which must hold it exactly once. */
function only(code: string, text: string): number {
  const at = code.indexOf(text);
  if (at === -1 || code.includes(text, at + 1)) {
    throw new Error(
      `basis_transcoder.js: expected exactly one "${text.slice(0, 60)}…" — a transcoder that makes ` +
        'its functions otherwise would be blocked by the browser copy’s policy',
    );
  }
  return at;
}

/** `code`, the transcoder three vendors, with its two uses of `Function` rewritten. */
export function withoutGeneratedCode(code: string): string {
  const invoker = only(code, INVOKER);
  const patched = code.slice(0, invoker) + INVOKER_CLOSURE + code.slice(invoker + INVOKER.length);
  const start = only(patched, CALLER_START);
  const end = only(patched, CALLER_END);
  if (end < start) throw new Error('basis_transcoder.js: its method caller is not as expected');
  const rewritten =
    patched.slice(0, start) + CALLER_CLOSURE + patched.slice(end + CALLER_END.length);
  if (/newFunc\(Function/.test(rewritten)) {
    throw new Error('basis_transcoder.js: a third place makes a function from text');
  }
  return MODIFIED_NOTICE + rewritten;
}
