// Turns TypeDoc's JSON types, signatures and comments into HTML for the API pages. Every type
// reference that points at a documented symbol becomes a link; everything else stays plain code.
import { marked } from 'marked';

const esc = s =>
  String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Third-party types worth linking out to; anything else from node_modules renders as plain code. */
const EXTERNAL_DOCS = {
  three: name => `https://threejs.org/docs/index.html?q=${encodeURIComponent(name)}`,
  '@types/three': name => `https://threejs.org/docs/index.html?q=${encodeURIComponent(name)}`,
  rxjs: name => `https://rxjs.dev/api?query=${encodeURIComponent(name)}`,
  'pixi.js': name => `https://pixijs.download/release/docs/index.html?search=${encodeURIComponent(name)}`,
};

export class Renderer {
  /**
   * @param resolve maps a TypeDoc reflection id to `{ url, name }` of the page (and anchor) that
   *   documents it, or undefined when it isn't documented
   */
  constructor(resolve) {
    this.resolve = resolve;
    this.brokenLinks = [];
    this.unplacedLinks = [];
  }

  // ---------------------------------------------------------------- types

  /** Renders a TypeDoc type node as HTML. `ctx` is 'top', 'union', 'array' or 'fn' (operator precedence). */
  type(t, ctx = 'top') {
    if (!t) return '<span class="tk-k">unknown</span>';
    switch (t.type) {
      case 'intrinsic':
        return `<span class="tk-k">${esc(t.name)}</span>`;
      case 'literal':
        if (t.value === null) return '<span class="tk-k">null</span>';
        if (typeof t.value === 'string') return `<span class="tk-s">${esc(JSON.stringify(t.value))}</span>`;
        if (typeof t.value === 'object') return `<span class="tk-n">${t.value.negative ? '-' : ''}${esc(t.value.value)}n</span>`;
        return `<span class="tk-n">${esc(String(t.value))}</span>`;
      case 'reference':
        return this.reference(t);
      case 'array': {
        const inner = this.type(t.elementType, 'array');
        return `${inner}[]`;
      }
      case 'union': {
        const html = t.types.map(x => this.type(x, 'union')).join(' <span class="tk-o">|</span> ');
        return ctx === 'array' || ctx === 'intersection' ? `(${html})` : html;
      }
      case 'intersection': {
        const html = t.types.map(x => this.type(x, 'intersection')).join(' <span class="tk-o">&amp;</span> ');
        return ctx === 'array' ? `(${html})` : html;
      }
      case 'tuple':
        return `[${(t.elements || []).map(x => this.type(x)).join(', ')}]`;
      case 'namedTupleMember':
        return `${esc(t.name)}${t.isOptional ? '?' : ''}: ${this.type(t.element)}`;
      case 'optional':
        return `${this.type(t.elementType, 'array')}?`;
      case 'rest':
        return `...${this.type(t.elementType, 'array')}`;
      case 'typeOperator':
        return `<span class="tk-k">${esc(t.operator)}</span> ${this.type(t.target, 'array')}`;
      case 'indexedAccess':
        return `${this.type(t.objectType, 'array')}[${this.type(t.indexType)}]`;
      case 'conditional':
        return `${this.type(t.checkType, 'array')} <span class="tk-k">extends</span> ${this.type(t.extendsType)} ? ${this.type(t.trueType)} : ${this.type(t.falseType)}`;
      case 'mapped': {
        const ro = t.readonlyModifier ? `${t.readonlyModifier === '-' ? '-' : ''}<span class="tk-k">readonly</span> ` : '';
        const opt = t.optionalModifier ? (t.optionalModifier === '-' ? '-?' : '?') : '';
        const as = t.nameType ? ` <span class="tk-k">as</span> ${this.type(t.nameType)}` : '';
        return `{ ${ro}[${esc(t.parameter)} <span class="tk-k">in</span> ${this.type(t.parameterType)}${as}]${opt}: ${this.type(t.templateType)} }`;
      }
      case 'query':
        return `<span class="tk-k">typeof</span> ${this.type(t.queryType)}`;
      case 'inferred':
        return `<span class="tk-k">infer</span> ${esc(t.name)}`;
      case 'predicate':
        return `${t.asserts ? '<span class="tk-k">asserts</span> ' : ''}${esc(t.name)}${t.targetType ? ` <span class="tk-k">is</span> ${this.type(t.targetType)}` : ''}`;
      case 'templateLiteral':
        return `<span class="tk-s">\`${esc(t.head)}${(t.tail || []).map(([x, text]) => `\${${this.type(x)}}${esc(text)}`).join('')}\`</span>`;
      case 'reflection':
        return this.reflectionType(t.declaration, ctx);
      case 'unknown':
        return esc(t.name);
      default:
        return esc(t.name || t.type);
    }
  }

  reference(t) {
    const args = t.typeArguments?.length ? `&lt;${t.typeArguments.map(a => this.type(a)).join(', ')}&gt;` : '';
    if (t.refersToTypeParameter) return `<span class="tk-tp">${esc(t.name)}</span>${args}`;
    const target = typeof t.target === 'number' ? this.resolve(t.target) : undefined;
    if (target) return `<a class="tk-ref" href="${esc(target.url)}">${esc(t.name)}</a>${args}`;
    const external = t.externalUrl || (t.package && EXTERNAL_DOCS[t.package]?.(t.name));
    if (external) {
      return `<a class="tk-ref tk-ext" href="${esc(external)}" title="${esc(t.package || '')}">${esc(t.name)}</a>${args}`;
    }
    return `<span class="tk-t"${t.package ? ` title="${esc(t.package)}"` : ''}>${esc(t.name)}</span>${args}`;
  }

  reflectionType(decl, ctx) {
    if (!decl) return '{}';
    if (decl.signatures?.length) {
      const fn = decl.signatures.map(s => this.arrowSignature(s)).join(' <span class="tk-o">|</span> ');
      return ctx === 'top' ? fn : `(${fn})`;
    }
    const parts = [];
    for (const idx of decl.indexSignatures || []) {
      const p = idx.parameters?.[0];
      parts.push(`[${esc(p?.name ?? 'key')}: ${this.type(p?.type)}]: ${this.type(idx.type)}`);
    }
    for (const c of decl.children || []) {
      const opt = c.flags?.isOptional ? '?' : '';
      const ro = c.flags?.isReadonly ? '<span class="tk-k">readonly</span> ' : '';
      if (c.signatures?.length && c.kind === 2048) {
        parts.push(`${esc(c.name)}${opt}${this.paramList(c.signatures[0])}: ${this.type(c.signatures[0].type)}`);
      } else if (c.getSignature || c.setSignature) {
        parts.push(`${c.setSignature ? '' : '<span class="tk-k">readonly</span> '}${esc(c.name)}: ${this.type(c.getSignature?.type ?? c.setSignature?.parameters?.[0]?.type)}`);
      } else {
        parts.push(`${ro}${esc(c.name)}${opt}: ${this.type(c.type)}`);
      }
    }
    if (!parts.length) return '{}';
    return `{ ${parts.join('; ')} }`;
  }

  /** Each type parameter on its own: `T extends X = Y`. */
  typeParamItems(tps) {
    return (tps || []).map(tp => {
      let s = `<span class="tk-tp">${esc(tp.name)}</span>`;
      if (tp.type) s += ` <span class="tk-k">extends</span> ${this.type(tp.type)}`;
      if (tp.default) s += ` = ${this.type(tp.default)}`;
      return s;
    });
  }

  /** `<T, U>`, one parameter per line when that would be too long for one. */
  typeParams(tps, { multiline = false } = {}) {
    if (!tps?.length) return '';
    const items = this.typeParamItems(tps);
    const one = `&lt;${items.join(', ')}&gt;`;
    if (!multiline || textLength(one) <= 60) return one;
    return `&lt;\n  ${items.join(',\n  ')},\n&gt;`;
  }

  param(p) {
    const rest = p.flags?.isRest ? '...' : '';
    const opt = p.flags?.isOptional || p.defaultValue ? '?' : '';
    return `${rest}<span class="tk-p">${esc(p.name)}</span>${opt}: ${this.type(p.type)}`;
  }

  paramList(sig, multiline = false) {
    const params = (sig.parameters || []).map(p => this.param(p));
    if (multiline && params.length) return `(\n  ${params.join(',\n  ')},\n)`;
    return `(${params.join(', ')})`;
  }

  arrowSignature(sig) {
    return `${this.typeParams(sig.typeParameters)}${this.paramList(sig)} <span class="tk-o">=&gt;</span> ${this.type(sig.type)}`;
  }

  /**
   * A full declaration line for a call signature: `name<T>(a: A): R`, broken onto one parameter
   * per line when it would be too long to read on one.
   */
  signature(sig, { name, kind, isStatic = false, isAbstract = false, isProtected = false }) {
    const mods = [isProtected && 'protected', isStatic && 'static', isAbstract && 'abstract']
      .filter(Boolean)
      .map(m => `<span class="tk-k">${m}</span> `)
      .join('');
    const prefix = kind === 'constructor' ? '<span class="tk-k">new</span> ' : kind === 'function' ? '<span class="tk-k">function</span> ' : '';
    const nameHtml = kind === 'constructor' ? esc(name) : `<span class="tk-fn">${esc(name)}</span>`;
    const ret = kind === 'constructor' ? '' : `: ${this.type(sig.type)}`;
    const one = `${mods}${prefix}${nameHtml}${this.typeParams(sig.typeParameters)}${this.paramList(sig)}${ret}`;
    if (textLength(one) <= 90) return one;
    return `${mods}${prefix}${nameHtml}${this.typeParams(sig.typeParameters)}${this.paramList(sig, true)}${ret}`;
  }

  // ---------------------------------------------------------------- comments

  /** Comment parts (text, code spans, inline `{@link}` tags) as one markdown string. */
  partsToMarkdown(parts, owner) {
    if (!parts?.length) return '';
    return parts
      .map(part => {
        if (part.kind !== 'inline-tag') return part.text;
        if (!/^@link/.test(part.tag)) return part.text;
        const label = part.text || part.tsLinkText || '';
        const code = part.tag === '@linkcode' || (part.tag === '@link' && !/\s/.test(label));
        const shown = code ? `\`${label}\`` : label;
        if (typeof part.target === 'number') {
          const target = this.resolve(part.target);
          if (target) return `[${shown}](${target.url})`;
          // TypeDoc resolved it, but to nothing with a page here
          this.unplacedLinks.push({ owner, link: label });
        } else if (typeof part.target === 'string') {
          return `[${shown}](${part.target})`;
        }
        if (part.target === undefined) this.brokenLinks.push({ owner, link: label });
        return shown;
      })
      .join('');
  }

  /**
   * Markdown as a list of segments: `{ html }` for prose and `{ code, lang }` for fenced code
   * blocks, which the pages render with Starlight's own code component.
   */
  segments(markdown) {
    if (!markdown?.trim()) return [];
    const tokens = marked.lexer(markdown);
    const out = [];
    let prose = [];
    const flush = () => {
      if (!prose.length) return;
      prose.links = tokens.links;
      out.push({ html: marked.parser(prose) });
      prose = [];
    };
    for (const token of tokens) {
      if (token.type === 'code') {
        flush();
        out.push({ code: token.text, lang: token.lang || 'ts' });
      } else {
        prose.push(token);
      }
    }
    flush();
    return out;
  }

  /** The first sentence of a markdown string, rendered inline (for tables and cards). */
  brief(markdown) {
    if (!markdown?.trim()) return '';
    return marked.parseInline(firstSentence(markdown));
  }

  /**
   * A comment as `{ summary, brief, blocks, modifiers }`: the summary as segments, its first
   * sentence as inline HTML, and the block tags (`@example`, `@returns`, `@deprecated`, ...).
   */
  comment(comment, owner) {
    if (!comment) return null;
    const md = this.partsToMarkdown(comment.summary, owner);
    const blocks = [];
    for (const b of comment.blockTags || []) {
      if (b.tag === '@param' || b.tag === '@typeParam' || b.tag === '@template') continue;
      let content = this.partsToMarkdown(b.content, owner);
      // TypeDoc keeps an @example's code without its fence when the comment didn't write one
      if (b.tag === '@example' && !/```/.test(content)) content = '```ts\n' + content.trim() + '\n```';
      blocks.push({ tag: b.tag.slice(1), name: b.name, segments: this.segments(content), text: content });
    }
    return {
      summary: this.segments(md),
      brief: this.brief(md),
      blocks,
      modifiers: (comment.modifierTags || []).map(m => m.slice(1)),
      empty: !md.trim() && !blocks.length,
    };
  }
}

/** The plain-text length of an HTML string (for line-breaking decisions). */
export function textLength(html) {
  return html.replace(/<[^>]+>/g, '').replace(/&[a-z]+;/g, 'x').length;
}

/**
 * The first sentence of a markdown string: up to the first period followed by whitespace that is
 * not inside a code span or link text, or the first blank line.
 */
export function firstSentence(md) {
  const text = md.trim();
  let tick = false;
  let bracket = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '`') tick = !tick;
    else if (!tick && c === '[') bracket++;
    else if (!tick && c === ']') bracket = Math.max(0, bracket - 1);
    else if (!tick && !bracket) {
      if (c === '\n' && text[i + 1] === '\n') return text.slice(0, i).trim();
      if (c === '.' && (i === text.length - 1 || /\s/.test(text[i + 1])) && !/\b(e\.g|i\.e|etc|vs)$/.test(text.slice(Math.max(0, i - 4), i))) {
        return text.slice(0, i + 1).trim();
      }
    }
  }
  return text;
}

export { esc };
