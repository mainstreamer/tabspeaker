// Runs inside the page (extension isolated world), injected after vendor/Readability.js.
// Turns the page's main content into a list of speakable segments:
//   { kind: 'heading' | 'p' | 'li' | 'quote' | 'note' | 'caption', text, level? }
// No top-level let/const/class: this file is injected again on every "Read".

globalThis.TABSPEAKER_extract = function (mode, opts) {
  opts = opts || {};

  var BLOCK_TAGS = new Set([
    'address', 'article', 'aside', 'blockquote', 'details', 'dialog', 'dd', 'div', 'dl', 'dt',
    'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul',
    'summary', 'tbody', 'thead', 'tr', 'td', 'th'
  ]);
  var SKIP_TAGS = new Set([
    'script', 'style', 'noscript', 'template', 'img', 'picture', 'video', 'audio', 'iframe',
    'svg', 'canvas', 'hr', 'br', 'button', 'input', 'select', 'textarea', 'form', 'nav',
    'aside', 'footer', 'math', 'object', 'embed', 'map'
  ]);
  // Class/id words that mark page furniture rather than content.
  var NOISE_WORDS = new Set([
    'cookie', 'cookies', 'consent', 'gdpr', 'newsletter', 'subscribe', 'subscription', 'paywall',
    'share', 'sharing', 'social', 'related', 'recommended', 'recirculation', 'promo', 'advert',
    'advertisement', 'ad', 'ads', 'sponsored', 'comments', 'comment', 'disqus', 'breadcrumb',
    'breadcrumbs', 'toc', 'sidebar', 'popup', 'modal', 'banner', 'skip'
  ]);

  var out = [];
  var quoteDepth = 0;
  var skipLevel = 0; // >0 while inside a back-matter section; ends at the next heading of that level or higher
  var BACK_MATTER = /^(references?|notes?|footnotes|endnotes|citations|sources|bibliography|external links|further reading|see also|related (articles|posts|stories)|comments?|share this( article| post)?|tags)$/i;

  function clean(t) {
    return (t || '')
      .replace(/https?:\/\/\S+/g, ' ')                        // bare URLs
      .replace(/\[(?:\d+|[a-z]|citation needed|edit|note \d+)\]/gi, ' ') // [1], [a], [edit]
      .replace(/(^|\s)\d{1,3}\](?=\s)/g, '$1')                // "25]" left from split footnotes
      .replace(/[\u2191\u21A9\u2934\u2B06]\uFE0E?/g, ' ')      // ↑ ↩ back-reference arrows
      .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ')    // emoji
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+([.,;:!?])/g, '$1')
      .trim();
  }

  function textOf(el) {
    var c = el.cloneNode(true);
    c.querySelectorAll('script, style, noscript, button, svg, img, .mw-editsection, sup.reference, ' +
      '.visually-hidden, .sr-only, .screen-reader-text, .screen-reader-only')
      .forEach(function (e) { e.remove(); });
    c.querySelectorAll('sup').forEach(function (e) {
      if (/^\s*\[?\s*(\d+|[a-z])\s*\]?\s*$/i.test(e.textContent)) e.remove(); // footnote markers
    });
    c.querySelectorAll('[aria-hidden="true"]').forEach(function (e) {
      if (e.textContent.trim().length < 3) e.remove();                     // heading "#" anchors, icons
    });
    return clean(c.textContent);
  }

  function push(kind, text, extra) {
    text = clean(text);
    if (!text || !/[\p{L}\p{N}]/u.test(text)) return;
    if (quoteDepth > 0 && (kind === 'p' || kind === 'li')) kind = 'quote';
    var prev = out[out.length - 1];
    if (prev && prev.text === text) return;
    var seg = { kind: kind, text: text };
    if (extra) for (var k in extra) seg[k] = extra[k];
    out.push(seg);
  }

  function isBlock(el) {
    var tag = el.tagName.toLowerCase();
    if (BLOCK_TAGS.has(tag)) return true;
    // An inline wrapper (e.g. <a> or <span>) around block content acts as a block.
    return !!el.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, pre, table, figure');
  }

  function walk(node) {
    var inline = [];
    function flush() {
      if (skipLevel) inline = [];
      if (!inline.length) return;
      var box = document.createElement('div');
      inline.forEach(function (n) { box.appendChild(n.cloneNode(true)); });
      push('p', textOf(box));
      inline = [];
    }
    Array.from(node.childNodes).forEach(function (child) {
      if (child.nodeType === 3) { inline.push(child); return; }
      if (child.nodeType !== 1) return;
      var tag = child.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag)) { if (tag === 'br') inline.push(document.createTextNode(' ')); return; }
      if (!isBlock(child)) { inline.push(child); return; }
      flush();
      block(child, tag);
    });
    flush();
  }

  function block(el, tag) {
    if (/^h[1-6]$/.test(tag)) {
      var level = +tag[1], text = textOf(el);
      if (skipLevel && level > skipLevel) return;
      skipLevel = BACK_MATTER.test(text) ? level : 0;
      if (!skipLevel) push('heading', text, { level: level });
      return;
    }
    if (skipLevel) return;
    switch (tag) {
      case 'figcaption':
        if (textOf(el)) push('caption', 'Figure: ' + textOf(el));
        return;
      case 'p': case 'dt': case 'dd': case 'summary':
        // Most <p> are plain, but some sites nest blocks in them.
        if (el.querySelector('p, div, ul, ol, blockquote, pre, table')) walk(el);
        else push('p', textOf(el));
        return;
      case 'ul': case 'ol':
        list(el, tag === 'ol');
        return;
      case 'blockquote':
        push('note', 'Quote.');
        quoteDepth++; walk(el); quoteDepth--;
        push('note', 'End of quote.');
        return;
      case 'pre':
        if (opts.readCode) push('p', el.textContent);
        else push('note', 'Code block skipped.');
        return;
      case 'table': {
        var rows = el.querySelectorAll('tr').length;
        var cap = el.querySelector('caption');
        if (cap && textOf(cap)) push('caption', 'Table: ' + textOf(cap));
        push('note', rows > 1 ? 'Table with ' + rows + ' rows skipped.' : 'Table skipped.');
        return;
      }
      case 'figure': {
        var fc = el.querySelector('figcaption');
        if (el.querySelector('pre')) block(el.querySelector('pre'), 'pre');
        else if (el.querySelector('table')) block(el.querySelector('table'), 'table');
        else if (el.querySelector('blockquote')) block(el.querySelector('blockquote'), 'blockquote');
        if (fc && textOf(fc)) push('caption', 'Figure: ' + textOf(fc));
        return;
      }
      case 'li':
        listItem(el, '');
        return;
      default:
        walk(el); // div, section, article, header, details, dl, ...
    }
  }

  function isToc(el) {
    var items = Array.from(el.querySelectorAll('li'));
    if (items.length < 3) return false;
    var here = location.origin + location.pathname;
    return items.every(function (li) {
      var a = li.querySelector('a[href]');
      if (!a) return false;
      var u;
      try { u = new URL(a.getAttribute('href'), location.href); } catch (e) { return false; }
      if (!u.hash || u.origin + u.pathname !== here) return false; // must point into this same page
      var own = li.cloneNode(true);
      own.querySelectorAll('ul, ol').forEach(function (e) { e.remove(); });
      return clean(own.textContent).length <= clean(a.textContent).length + 6;
    });
  }

  function list(el, ordered) {
    if (isToc(el)) {
      var prev = out[out.length - 1];
      if (prev && prev.kind === 'p' && prev.text.length < 40 && /:$/.test(prev.text)) out.pop(); // "In this article:"
      return;
    }
    var n = 0;
    Array.from(el.children).forEach(function (li) {
      if (li.tagName.toLowerCase() !== 'li') { walk(li); return; }
      n++;
      listItem(li, ordered ? n + '. ' : '');
    });
  }

  function listItem(li, prefix) {
    var own = li.cloneNode(true);
    own.querySelectorAll('ul, ol').forEach(function (e) { e.remove(); });
    push('li', prefix + textOf(own));
    li.querySelectorAll('ul, ol').forEach(function (sub) {
      if (sub.parentElement && sub.parentElement.closest('li') === li) list(sub, sub.tagName.toLowerCase() === 'ol');
    });
  }

  // Block-built articles (BBC and similar): the story is a run of sibling blocks such as
  // data-block="text" / "subheadline" / "image", or data-component="text-block" / ...
  // Readability scores each block separately and can drop everything after an image,
  // so when a page has these blocks, read them directly in page order.
  var BLOCK_SEL = '[data-block], [data-component$="-block"]';
  var TEXT_BLOCK_SEL = '[data-block="text"], [data-component="text-block"]';

  function blockKind(el) {
    return (el.getAttribute('data-block') || el.getAttribute('data-component') || '').replace(/-block$/, '');
  }

  function commonAncestor(nodes) {
    var a = nodes[0].parentElement;
    while (a && !nodes.every(function (n) { return a.contains(n); })) a = a.parentElement;
    return a;
  }

  function readBlocks(doc) {
    var texts = Array.from(doc.querySelectorAll(TEXT_BLOCK_SEL));
    if (texts.length < 2) return false;
    var root = commonAncestor(texts) || doc.body;
    var blocks = Array.from(root.querySelectorAll(BLOCK_SEL)).filter(function (el) {
      return !(el.parentElement && el.parentElement.closest(BLOCK_SEL)); // outermost blocks only
    });
    blocks.forEach(function (el) {
      var kind = blockKind(el);
      if (kind === 'headline') push('heading', textOf(el), { level: 1 });
      else if (kind === 'subheadline' || kind === 'crosshead') push('heading', textOf(el), { level: 2 });
      else if (kind === 'text' || /list$/.test(kind) || kind === 'quote') walk(el);
      else if (kind === 'image') {
        var cap = el.querySelector('figcaption');
        if (cap && textOf(cap)) push('caption', 'Figure: ' + textOf(cap));
      }
      // byline, metadata, media, links, promos ... are not read
    });
    return out.length > 0;
  }

  function words(s) { return (s || '').toLowerCase().split(/[^a-z]+/).filter(Boolean); }

  function prune(doc) {
    doc.querySelectorAll(
      'script, style, noscript, template, nav, aside, footer, form, dialog, button, iframe, ' +
      '[hidden], [role="navigation"], [role="complementary"], [role="banner"], [role="contentinfo"], ' +
      '[role="dialog"], [role="alertdialog"], [role="search"], [data-tabspeaker-hidden]'
    ).forEach(function (e) { e.remove(); });
    doc.querySelectorAll('.mw-editsection').forEach(function (e) { e.remove(); });
    doc.querySelectorAll('.headerlink, a.anchor, a.heading-anchor, a.anchor-link').forEach(function (e) {
      if (e.textContent.trim().length < 3) e.remove(); // "#", "¶" — but MDN puts the heading text in here
    });
    doc.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(function (h) {
      var p = h.parentElement;
      if (p && p.tagName === 'DIV' && p.children.length === 1 && clean(p.textContent) === clean(h.textContent)) p.replaceWith(h);
    });
    // Site header (but not an <article>'s own header, which holds the headline).
    doc.querySelectorAll('header').forEach(function (h) {
      if (!h.closest('article, main, [role="main"]')) h.remove();
    });
    doc.querySelectorAll('[class], [id]').forEach(function (e) {
      if (!e.isConnected) return;
      var tag = e.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'article' || tag === 'main') return;
      if (e.querySelector('article, main, h1')) return;
      var ws = words(typeof e.className === 'string' ? e.className : '').concat(words(e.id));
      if (ws.some(function (w) { return NOISE_WORDS.has(w); })) e.remove();
    });
  }

  // Mark elements that are invisible in the live page so the clone can drop them.
  function markHidden() {
    if (!document.body || typeof document.body.checkVisibility !== 'function') return [];
    var marked = [];
    document.body.querySelectorAll('*').forEach(function (e) {
      if (e.closest('[data-tabspeaker-hidden]')) return;
      if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
        e.setAttribute('data-tabspeaker-hidden', '');
        marked.push(e);
      }
    });
    return marked;
  }

  function similar(a, b) {
    var x = words(a).join(' '), y = words(b).join(' ');
    if (!x || !y) return false;
    return x === y || x.indexOf(y.slice(0, 40)) >= 0 || y.indexOf(x.slice(0, 40)) >= 0;
  }

  var title = '', byline = '', site = '';

  if (mode === 'selection') {
    var sel = window.getSelection();
    var active = document.activeElement;
    var fieldText = active && /^(textarea|input)$/i.test(active.tagName) && typeof active.selectionStart === 'number'
      ? active.value.slice(active.selectionStart, active.selectionEnd) : '';
    if ((!sel || sel.isCollapsed) && !fieldText) return { error: 'Nothing is selected on the page.' };
    if (fieldText) {
      fieldText.split(/\n\s*\n/).forEach(function (p) { push('p', p); });
    } else {
      var box = document.createElement('div');
      for (var i = 0; i < sel.rangeCount; i++) box.appendChild(sel.getRangeAt(i).cloneContents());
      walk(box);
      if (!out.length) push('p', sel.toString());
    }
    title = document.title;
  } else {
    var marked = markHidden();
    var clone = document.cloneNode(true);
    marked.forEach(function (e) { e.removeAttribute('data-tabspeaker-hidden'); });
    prune(clone);
    var article = null;
    if (readBlocks(clone)) {
      var headline = out.find(function (s) { return s.kind === 'heading' && s.level === 1; });
      title = headline ? headline.text : document.title; // the on-page headline, not the SEO <title>
    } else {
      try { article = new Readability(clone, { charThreshold: 300 }).parse(); } catch (e) { article = null; }
    }
    if (out.length) {
      // already read by readBlocks()
    } else if (article && article.content && article.textContent && article.textContent.trim().length > 200) {
      title = article.title || document.title;
      byline = article.byline || '';
      site = article.siteName || '';
      walk(new DOMParser().parseFromString(article.content, 'text/html').body);
    } else {
      var clone2 = document.cloneNode(true);
      prune(clone2);
      title = document.title;
      walk(clone2.querySelector('article, main, [role="main"]') || clone2.body);
    }
    title = clean(title);
    var h1 = document.querySelector('main h1, article h1') || document.querySelector('h1');
    var h1Text = h1 ? clean(h1.textContent) : '';
    if (h1Text && h1Text.length > 3 && title.toLowerCase().indexOf(h1Text.toLowerCase()) >= 0) title = h1Text;
    else title = title.replace(/\s+[|\-–—·:]\s+[^|\-–—·:]{1,40}$/, '') || title; // "Story — Site Name"
    var first = out.find(function (s) { return s.kind === 'heading'; });
    var titleIdx = 0;
    if (title && !(first && out.indexOf(first) < 3 && similar(first.text, title))) {
      out.unshift({ kind: 'heading', level: 1, text: title });
    } else if (first) {
      titleIdx = out.indexOf(first);
    }
    byline = clean(byline);
    if (byline && byline.length < 120 && !out.some(function (s) { return s.text.indexOf(byline) >= 0; })) {
      out.splice(titleIdx + 1, 0, { kind: 'note', text: /^by\b/i.test(byline) ? byline : 'By ' + byline });
    }
  }

  return { title: title, byline: byline, site: site, url: location.href, segments: out };
};
