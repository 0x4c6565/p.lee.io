// Renders Markdown to sanitised HTML. Pastes are untrusted and the encryption
// key lives in the page URL, so nothing may reach the DOM without first going
// through DOMPurify.

var MarkdownRenderer = (function() {
    // DOMPurify prepends this to every id/name in the document (SANITIZE_NAMED_PROPS),
    // which stops pastes from clashing with the application's own element IDs
    var ID_PREFIX = 'user-content-';

    var SANITIZE_OPTIONS = {
        USE_PROFILES: { html: true },
        SANITIZE_NAMED_PROPS: true,
        FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'],
        FORBID_ATTR: ['style'],
        RETURN_DOM_FRAGMENT: true
    };

    // Code block language -> CodeMirror mode. Only modes bundled in
    // codemirror/mode.js are listed, anything else is displayed as plain text
    var LANGUAGES = {
        'asp': 'application/x-aspx',
        'aspx': 'application/x-aspx',
        'bash': 'text/x-sh',
        'c': 'text/x-csrc',
        'c#': 'text/x-csharp',
        'c++': 'text/x-c++src',
        'coffee': 'text/x-coffeescript',
        'coffeescript': 'text/x-coffeescript',
        'console': 'text/x-sh',
        'cpp': 'text/x-c++src',
        'cs': 'text/x-csharp',
        'csharp': 'text/x-csharp',
        'css': 'text/css',
        'django': 'text/x-django',
        'docker': 'text/x-dockerfile',
        'dockerfile': 'text/x-dockerfile',
        'erlang': 'text/x-erlang',
        'go': 'text/x-go',
        'golang': 'text/x-go',
        'html': 'text/html',
        'http': 'message/http',
        'java': 'text/x-java',
        'javascript': 'text/javascript',
        'jinja': 'jinja2',
        'jinja2': 'jinja2',
        'js': 'text/javascript',
        'json': 'application/json',
        'jsonc': 'application/json',
        'less': 'text/x-less',
        'lua': 'text/x-lua',
        'markdown': 'text/x-markdown',
        'md': 'text/x-markdown',
        'mariadb': 'text/x-mariadb',
        'mssql': 'text/x-mssql',
        'mysql': 'text/x-mysql',
        'nginx': 'text/x-nginx-conf',
        'objc': 'text/x-objectivec',
        'objectivec': 'text/x-objectivec',
        'perl': 'text/x-perl',
        'pgsql': 'text/x-pgsql',
        'php': 'application/x-httpd-php-open',
        'pl': 'text/x-perl',
        'postgres': 'text/x-pgsql',
        'postgresql': 'text/x-pgsql',
        'powershell': 'application/x-powershell',
        'pp': 'text/x-puppet',
        'ps1': 'application/x-powershell',
        'puppet': 'text/x-puppet',
        'pwsh': 'application/x-powershell',
        'py': 'text/x-python',
        'python': 'text/x-python',
        'r': 'text/x-rsrc',
        'rb': 'text/x-ruby',
        'rs': 'text/x-rustsrc',
        'rst': 'text/x-rst',
        'ruby': 'text/x-ruby',
        'rust': 'text/x-rustsrc',
        'sass': 'text/x-sass',
        'scss': 'text/x-scss',
        'sh': 'text/x-sh',
        'shell': 'text/x-sh',
        'sql': 'text/x-sql',
        'swift': 'text/x-swift',
        'ts': 'application/typescript',
        'tsql': 'text/x-mssql',
        'typescript': 'application/typescript',
        'vb': 'text/x-vb',
        'vbnet': 'text/x-vb',
        'xml': 'application/xml',
        'yaml': 'text/x-yaml',
        'yml': 'text/x-yaml',
        'zsh': 'text/x-sh'
    };

    function render(source, container) {
        var fragment = DOMPurify.sanitize(marked.parse(source, { gfm: true }), SANITIZE_OPTIONS);

        var codeBlocks = findCodeBlocks(fragment);
        stripClasses(fragment);
        highlightCode(codeBlocks);
        addCallouts(fragment);
        restrictInputs(fragment);
        addHeadingIds(fragment);
        openLinksInNewTab(fragment);

        container.replaceChildren(fragment);
    }

    // The language is held in the class, so this must run before stripClasses
    function findCodeBlocks(fragment) {
        var blocks = [];
        fragment.querySelectorAll('pre > code').forEach(function(code) {
            var match = code.className.match(/(?:^|\s)language-(\S+)/);
            blocks.push({ code: code, language: match ? match[1].toLowerCase() : '' });
        });

        return blocks;
    }

    // Stops pastes from picking up the application's own styles. Any classes we
    // add ourselves must be added after this
    function stripClasses(fragment) {
        fragment.querySelectorAll('[class]').forEach(function(el) {
            el.removeAttribute('class');
        });
    }

    function highlightCode(blocks) {
        blocks.forEach(function(block) {
            if (Object.prototype.hasOwnProperty.call(LANGUAGES, block.language)) {
                highlight(block.code, LANGUAGES[block.language]);
            }
        });
    }

    function highlight(code, mode) {
        var output = document.createDocumentFragment();
        var stalled = 0;

        try {
            // runMode's own DOM output converts tabs to spaces, which would break
            // copying things like Makefiles, so build the nodes here instead
            CodeMirror.runMode(code.textContent, mode, function(text, style) {
                // runMode loops forever if a mode stops consuming input
                stalled = (text === '') ? stalled + 1 : 0;
                if (stalled > 10) {
                    throw new Error('Mode failed to advance: ' + mode);
                }

                var node = document.createTextNode(text);
                if (style) {
                    var span = document.createElement('span');
                    span.className = 'cm-' + style.trim().replace(/ +/g, ' cm-');
                    span.appendChild(node);
                    node = span;
                }
                output.appendChild(node);
            });
        } catch(e) {
            // Leave the block as plain text
            console.warn(e);
            return;
        }

        code.className = 'cm-s-default';
        code.replaceChildren(output);
    }

    // GitHub style callouts: a blockquote starting with a line such as [!WARNING]
    function addCallouts(fragment) {
        fragment.querySelectorAll('blockquote > p:first-child').forEach(function(paragraph) {
            var text = paragraph.firstChild;
            if (text === null || text.nodeType !== Node.TEXT_NODE) {
                return;
            }

            var match = text.data.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(\n|$)/i);
            if (match === null) {
                return;
            }

            // The marker must be on a line of its own
            var next = text.nextSibling;
            if (match[2] === '' && next !== null) {
                if (next.nodeName !== 'BR') {
                    return;
                }
                next.remove();
            }

            var type = match[1].toLowerCase();
            var title = document.createElement('p');
            title.className = 'callout-title';
            title.textContent = type.charAt(0).toUpperCase() + type.substring(1);

            paragraph.parentNode.className = 'callout callout-' + type;
            paragraph.before(title);

            text.data = text.data.substring(match[0].length);
            if (paragraph.textContent.trim() === '' && paragraph.children.length === 0) {
                paragraph.remove();
            }
        });
    }

    // Task lists need checkboxes, but nothing else should accept input
    function restrictInputs(fragment) {
        fragment.querySelectorAll('input').forEach(function(input) {
            if (input.type === 'checkbox') {
                input.disabled = true;
            } else {
                input.remove();
            }
        });
    }

    // Generates the same anchors as GitHub, so existing tables of contents work
    function addHeadingIds(fragment) {
        var used = new Set();

        fragment.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach(function(heading) {
            if (heading.id) {
                return;
            }

            var slug = heading.textContent.trim().toLowerCase()
                .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
                .replace(/ /g, '-');
            var unique = slug;
            for (var i = 1; used.has(unique); i++) {
                unique = slug + '-' + i;
            }

            used.add(unique);
            heading.id = ID_PREFIX + unique;
        });
    }

    function isAnchor(link) {
        return link.getAttribute('href').trim().charAt(0) === '#';
    }

    function openLinksInNewTab(fragment) {
        fragment.querySelectorAll('a[href], area[href]').forEach(function(link) {
            if (isAnchor(link)) {
                link.removeAttribute('target');
            } else {
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
            }
        });
    }

    // Following an anchor normally would replace the URL hash, and with it the
    // paste's encryption key, so scroll to the target manually
    function handleAnchorClick(e) {
        var link = e.target.closest('a[href], area[href]');
        if (link === null || !isAnchor(link)) {
            return;
        }

        e.preventDefault();

        var name = link.getAttribute('href').trim().substring(1);
        try {
            name = decodeURIComponent(name);
        } catch(err) {}

        if (name === '') {
            e.currentTarget.scrollTop = 0;
            return;
        }

        var target = document.getElementById(ID_PREFIX + name)
            || document.getElementsByName(ID_PREFIX + name)[0];
        if (target) {
            target.scrollIntoView();
        }
    }

    return {
        render: render,
        handleAnchorClick: handleAnchorClick
    };
})();
