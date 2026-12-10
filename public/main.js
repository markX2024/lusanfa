(function () {
    var I = window.__I18N__;
    var t = I ? I.t : function (k) { return k; };

    function formatDate(dateStr) {
        if (I) return I.formatDate(dateStr);
        var d = new Date(dateStr);
        var m = String(d.getMonth() + 1).padStart(2, '0');
        var day = String(d.getDate()).padStart(2, '0');
        return d.getFullYear() + '-' + m + '-' + day;
    }

    function escapeHtml(str) {
        var div = document.createElement('div');
        div.textContent = str || '';
        return div.innerHTML;
    }

    async function loadPosts() {
        try {
            var res = await fetch('public/posts/index.json');
            if (!res.ok) return [];
            var posts = await res.json();
            return posts.sort(function (a, b) {
                return new Date(b.date) - new Date(a.date);
            });
        } catch (e) {
            return [];
        }
    }

    var CARD_IDX = 0;
    var cachedPosts = null;

    function createPostCard(post) {
        CARD_IDX++;
        var idx = String(CARD_IDX).padStart(2, '0');
        var html = '<a href="/blog-detail.html?slug=' + encodeURIComponent(post.slug) + '" class="post-card">' +
            '<div>' +
            '<div class="card-num">' + idx + '</div>' +
            '<h3>' + escapeHtml(post.title) + '</h3>' +
            '<p class="post-excerpt">' + escapeHtml(post.excerpt || '') + '</p>' +
            '</div>' +
            '<div class="card-bottom">' +
            '<div class="post-date">' + formatDate(post.date) + '</div>' +
            '<div class="arrow">→</div>' +
            '</div>' +
            '</a>';
        return html;
    }

    window.loadLatestPosts = async function (count) {
        var container = document.getElementById('latest-posts');
        if (!container) return;
        var posts = await loadPosts();
        cachedPosts = posts;
        if (posts.length === 0) {
            container.innerHTML = '<p class="loading">' + escapeHtml(t('blog.noPosts')) + '</p>';
            return;
        }
        var latest = posts.slice(0, count);
        CARD_IDX = 0;
        container.innerHTML = latest.map(createPostCard).join('');
        attachCardSpot();
    };

    window.loadAllPosts = async function () {
        var container = document.getElementById('all-posts');
        var archiveContainer = document.getElementById('archive-view');
        var emptyState = document.getElementById('empty-state');
        var searchInput = document.getElementById('search-input');
        var tagFilter = document.getElementById('tag-filter');
        var viewToggle = document.getElementById('view-toggle');
        var catTabs = document.getElementById('cat-tabs');
        if (!container) return;

        var CAT_LIST = ['数学', '大模型', 'Agent', '架构'];
        try {
            var cr = await fetch('public/posts/categories.json');
            if (cr.ok) CAT_LIST = await cr.json();
        } catch (e) {}

        function inferCategory(p) {
            if (p.category && CAT_LIST.indexOf(p.category) >= 0) return p.category;
            var tags = p.tags || [];
            for (var i = 0; i < CAT_LIST.length; i++) {
                if (tags.indexOf(CAT_LIST[i]) >= 0) return CAT_LIST[i];
            }
            return CAT_LIST.length > 0 ? CAT_LIST[CAT_LIST.length - 1] : '';
        }

        if (catTabs) {
            catTabs.innerHTML = '<button class="cat-tab on" data-cat="">全部</button>' +
                CAT_LIST.map(function (c) {
                    return '<button class="cat-tab" data-cat="' + escapeHtml(c) + '">' + escapeHtml(c) + '</button>';
                }).join('');
        }

        var allPosts = await loadPosts();
        cachedPosts = allPosts;
        allPosts.forEach(function (p) { p._cat = inferCategory(p); });

        if (allPosts.length === 0) {
            container.style.display = 'none';
            if (archiveContainer) archiveContainer.style.display = 'none';
            if (emptyState) emptyState.style.display = 'block';
            return;
        }

        var allTags = [];
        var seen = {};
        allPosts.forEach(function (p) {
            (p.tags || []).forEach(function (tag) {
                if (!seen[tag]) { seen[tag] = true; allTags.push(tag); }
            });
        });
        allTags.sort();

        function updateTagFilter() {
            if (!tagFilter) return;
            var curVal = tagFilter.value;
            tagFilter.innerHTML = '<option value="">' + escapeHtml(t('blog.allTags')) + '</option>' +
                allTags.map(function (tag) {
                    return '<option value="' + escapeHtml(tag) + '">' + escapeHtml(tag) + '</option>';
                }).join('');
            tagFilter.value = curVal;
        }

        updateTagFilter();

        var currentCat = '';

        function renderCards(filtered) {
            if (filtered.length === 0) {
                container.innerHTML = '';
                if (emptyState) emptyState.style.display = 'block';
                container.style.display = 'none';
                if (archiveContainer) archiveContainer.style.display = 'none';
                return;
            }
            if (emptyState) emptyState.style.display = 'none';
            CARD_IDX = 0;
            container.innerHTML = filtered.map(createPostCard).join('');
            container.style.display = '';
            if (archiveContainer) archiveContainer.style.display = 'none';
            attachCardSpot();
        }

        function renderArchiveView(filtered) {
            if (!archiveContainer) return;
            archiveContainer.innerHTML = renderArchive(filtered);
            archiveContainer.style.display = 'block';
            container.style.display = 'none';
        }

        renderCards(allPosts);

        var currentView = 'cards';

        function doFilter() {
            var keyword = searchInput ? searchInput.value.toLowerCase() : '';
            var tag = tagFilter ? tagFilter.value : '';
            var filtered = allPosts.filter(function (p) {
                var mk = !keyword ||
                    p.title.toLowerCase().includes(keyword) ||
                    (p.excerpt || '').toLowerCase().includes(keyword) ||
                    (p.tags || []).some(function (tg) { return tg.toLowerCase().includes(keyword); });
                var mt = !tag || (p.tags || []).indexOf(tag) !== -1;
                var mc = !currentCat || p._cat === currentCat;
                return mk && mt && mc;
            });
            if (currentView === 'archive') {
                renderArchiveView(filtered);
            } else {
                renderCards(filtered);
            }
        }

        if (catTabs) {
            catTabs.querySelectorAll('.cat-tab').forEach(function (tab) {
                tab.addEventListener('click', function () {
                    catTabs.querySelectorAll('.cat-tab').forEach(function (t) { t.classList.remove('on'); });
                    tab.classList.add('on');
                    currentCat = tab.getAttribute('data-cat') || '';
                    doFilter();
                });
            });
        }

        if (viewToggle) {
            viewToggle.querySelectorAll('[data-view]').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var v = btn.getAttribute('data-view');
                    if (v === currentView) return;
                    currentView = v;
                    viewToggle.querySelectorAll('[data-view]').forEach(function (b) {
                        b.classList.toggle('on', b === btn);
                    });
                    doFilter();
                });
            });
        }

        if (searchInput) searchInput.addEventListener('input', doFilter);
        if (tagFilter) tagFilter.addEventListener('change', doFilter);

        window.__refreshAllPostsLocale = function () {
            updateTagFilter();
            doFilter();
        };
    };

    function protectMathBlocks(src) {
        var blocks = [];
        var placeholder = function (i) { return '\u0000BLOCK' + i + '\u0000'; };
        var text = src
            .replace(/\$\$[\s\S]*?\$\$/g, function (m) { blocks.push(m); return placeholder(blocks.length - 1); })
            .replace(/\\\[[\s\S]*?\\\]/g, function (m) { blocks.push(m); return placeholder(blocks.length - 1); })
            .replace(/\\\([\s\S]*?\\\)/g, function (m) { blocks.push(m); return placeholder(blocks.length - 1); })
            .replace(/\$[^$\n]+\$/g, function (m) { blocks.push(m); return placeholder(blocks.length - 1); });
        return { text: text, blocks: blocks };
    }

    function restoreMathBlocks(html, blocks) {
        return html.replace(/\u0000BLOCK(\d+)\u0000/g, function (_, idx) {
            return blocks[parseInt(idx, 10)] || '';
        });
    }

    window.loadArticle = async function (slug) {
        var container = document.getElementById('article-container');
        if (!container) return;
        var tocSidebar = document.getElementById('toc-sidebar');
        var commentSection = document.getElementById('comment-section');
        var navContainer = document.getElementById('article-nav');
        try {
            var idxRes = await fetch('public/posts/index.json');
            if (!idxRes.ok) throw new Error('index not found');
            var index = await idxRes.json();
            var sortedIndex = index.slice().sort(function (a, b) {
                return new Date(b.date) - new Date(a.date);
            });
            var meta = index.find(function (p) { return p.slug === slug; });
            if (!meta) { container.innerHTML = '<p class="loading">' + escapeHtml(t('detail.notFound')) + '</p>'; return; }

            var postContent = '';
            var hasEmbeddedContent = meta.content && meta.content.trim();
            if (hasEmbeddedContent) {
                postContent = meta.content;
            } else if (meta.filename) {
                try {
                    var fileRes = await fetch('public/posts/' + meta.filename);
                    if (fileRes.ok) {
                        if (/\.md$/i.test(meta.filename)) {
                            postContent = await fileRes.text();
                        } else {
                            var full = await fileRes.json();
                            postContent = full.content || '';
                        }
                    }
                } catch (e2) {}
            }

            var markedLib = window.marked;
            if (!markedLib) {
                await new Promise(function (resolve, reject) {
                    var s = document.createElement('script');
                    s.src = 'https://cdn.jsdelivr.net/npm/marked/marked.min.js';
                    s.onload = resolve;
                    s.onerror = reject;
                    document.head.appendChild(s);
                });
                markedLib = window.marked;
            }

            markedLib.setOptions({ breaks: false });

            var mathProtected = protectMathBlocks(postContent || '');
            var markedHtml = markedLib.parse(mathProtected.text);
            markedHtml = restoreMathBlocks(markedHtml, mathProtected.blocks);

            var dateStr = formatDate(meta.date);
            var tagsHtml = (meta.tags || []).map(function (tg) {
                return '<span class="tag">' + escapeHtml(tg) + '</span>';
            }).join('');

            var zhChars = (postContent || '').match(/[\u4e00-\u9fa5]/g) || [];
            var words = (postContent || '').replace(/[\s\u4e00-\u9fa5]/g, '').length;
            var readingMin = Math.max(1, Math.round(zhChars.length / 300 + words / 400));
            var metaExtra = readingMin + ' ' + t('detail.readMin');

            var summaryHtml = generateSummaryCard(postContent);
            container.innerHTML =
                '<h1 class="article-title">' + escapeHtml(meta.title) + '</h1>' +
                '<div class="article-meta">' + dateStr + ' · ' + metaExtra + (tagsHtml ? ' · ' + tagsHtml : '') + '</div>' +
                summaryHtml +
                '<div class="article-content">' + markedHtml + '</div>';

            if (typeof renderMathInElement === 'function') {
                renderMathInElement(container, {
                    delimiters: [
                        { left: '$$', right: '$$', display: true },
                        { left: '$', right: '$', display: false },
                        { left: '\\[', right: '\\]', display: true },
                        { left: '\\(', right: '\\)', display: false }
                    ],
                    throwOnError: false
                });
            }

            document.title = meta.title + t('common.articleSuffix');

            injectHeadingIds(container);
            var toc = buildToc(container);
            if (tocSidebar) {
                if (toc.length) {
                    tocSidebar.innerHTML = '<div class="toc-title">' + escapeHtml(t('detail.toc')) + '</div>' + toc.join('');
                    attachTocScrollSpy(container, tocSidebar);
                    tocSidebar.classList.add('visible');
                } else {
                    tocSidebar.classList.remove('visible');
                }
            }

            if (navContainer) {
                var navHtml = buildPrevNext(sortedIndex, slug);
                if (navHtml) {
                    navContainer.innerHTML = navHtml;
                    navContainer.style.display = 'flex';
                } else {
                    navContainer.style.display = 'none';
                }
            }

            if (commentSection) {
                commentSection.style.display = 'block';
                renderComments(slug, commentSection);
            }

            setTimeout(function () { window.scrollTo({ top: 0, behavior: 'instant' }); }, 50);
        } catch (e) {
            container.innerHTML = '<p class="loading">' + escapeHtml(t('detail.loadFailed') + e.message) + '</p>';
        }
    };

    function generateSummaryCard(md) {
        if (!md) return '';
        var clean = md.replace(/^[\s#>*\-]+/gm, '').replace(/[*`]/g, '');
        var paras = clean.split(/\n{2,}/).filter(function (p) {
            var trimmed = p.trim();
            return trimmed.length > 15 && !trimmed.startsWith('```') && !trimmed.startsWith('http');
        });
        var summaryParas = paras.slice(0, 3);
        if (!summaryParas.length) return '';
        var html = summaryParas.map(function (p) {
            return '<p>' + escapeHtml(p.trim().substring(0, 240)) + '</p>';
        }).join('');
        return '<div class="summary-card">' +
            '<div class="summary-title">' + escapeHtml(t('detail.summary')) + '</div>' +
            html + '</div>';
    }

    function injectHeadingIds(container) {
        var headings = container.querySelectorAll('.article-content h2, .article-content h3');
        headings.forEach(function (h, i) {
            h.id = 'heading-' + i;
        });
    }

    function buildToc(container) {
        var headings = container.querySelectorAll('.article-content h2, .article-content h3');
        var items = [];
        headings.forEach(function (h) {
            var level = h.tagName.toLowerCase() === 'h3' ? 2 : 1;
            items.push('<a href="#' + h.id + '" class="toc-item toc-l' + level + '" data-toc-target="' + h.id + '">' +
                escapeHtml(h.textContent.trim()) + '</a>');
        });
        return items;
    }

    function attachTocScrollSpy(container, tocSidebar) {
        var tocLinks = tocSidebar.querySelectorAll('.toc-item');
        var targets = [];
        tocLinks.forEach(function (link) {
            var id = link.getAttribute('data-toc-target');
            var el = document.getElementById(id);
            if (el) targets.push({ link: link, el: el });
        });
        if (!targets.length) return;

        function onScroll() {
            var scrollTop = window.scrollY || document.documentElement.scrollTop;
            var current = targets[0];
            for (var i = 0; i < targets.length; i++) {
                if (targets[i].el.offsetTop - 100 <= scrollTop) {
                    current = targets[i];
                } else {
                    break;
                }
            }
            tocLinks.forEach(function (l) { l.classList.remove('active'); });
            if (current) current.link.classList.add('active');
        }

        tocLinks.forEach(function (link) {
            link.addEventListener('click', function (e) {
                e.preventDefault();
                var id = link.getAttribute('data-toc-target');
                var el = document.getElementById(id);
                if (el) {
                    var top = el.getBoundingClientRect().top + window.scrollY - 70;
                    window.scrollTo({ top: top, behavior: 'smooth' });
                }
            });
        });

        window.addEventListener('scroll', onScroll, { passive: true });
        onScroll();
    }

    function buildPrevNext(sortedIndex, currentSlug) {
        var curIdx = -1;
        for (var i = 0; i < sortedIndex.length; i++) {
            if (sortedIndex[i].slug === currentSlug) { curIdx = i; break; }
        }
        if (curIdx === -1) return '';
        var prev = curIdx + 1 < sortedIndex.length ? sortedIndex[curIdx + 1] : null;
        var next = curIdx - 1 >= 0 ? sortedIndex[curIdx - 1] : null;
        var html = '';
        if (prev) {
            html += '<a href="/blog-detail.html?slug=' + encodeURIComponent(prev.slug) + '" class="nav-prev">' +
                '<span class="nav-label">&larr; ' + escapeHtml(t('detail.prev')) + '</span>' +
                '<span class="nav-title">' + escapeHtml(prev.title) + '</span>' +
                '</a>';
        }
        if (next) {
            html += '<a href="/blog-detail.html?slug=' + encodeURIComponent(next.slug) + '" class="nav-next">' +
                '<span class="nav-label">' + escapeHtml(t('detail.next')) + ' &rarr;</span>' +
                '<span class="nav-title">' + escapeHtml(next.title) + '</span>' +
                '</a>';
        }
        return html;
    }

    function renderComments(slug, section) {
        var listEl = section.querySelector('.comment-list');
        var inputName = section.querySelector('.comment-name');
        var inputText = section.querySelector('.comment-text');
        var submitBtn = section.querySelector('.comment-submit');

        function load() {
            try {
                var raw = localStorage.getItem('comments:' + slug);
                return raw ? JSON.parse(raw) : [];
            } catch (e) { return []; }
        }
        function save(list) {
            localStorage.setItem('comments:' + slug, JSON.stringify(list));
        }

        function fmtTime(ts) {
            var now = Date.now();
            var diff = now - ts;
            var m = Math.floor(diff / 60000);
            if (m < 1) return t('comment.justNow');
            if (m < 60) return m + ' ' + t('comment.minAgo');
            var h = Math.floor(m / 60);
            if (h < 24) return h + ' ' + t('comment.hourAgo');
            var d = Math.floor(h / 24);
            if (d < 30) return d + ' ' + t('comment.dayAgo');
            var dt = new Date(ts);
            return (dt.getMonth() + 1) + '/' + dt.getDate();
        }

        function render() {
            var list = load();
            if (!list.length) {
                listEl.innerHTML = '<div class="comment-empty">' + escapeHtml(t('comment.empty')) + '</div>';
                return;
            }
            listEl.innerHTML = list.slice().reverse().map(function (c) {
                return '<div class="comment-item">' +
                    '<div class="comment-head">' +
                    '<span class="comment-name">' + escapeHtml(c.name || '匿名') + '</span>' +
                    '<span class="comment-time">' + fmtTime(c.time) + '</span>' +
                    '</div>' +
                    '<div class="comment-body">' + escapeHtml(c.content) + '</div>' +
                    '</div>';
            }).join('');
        }

        render();

        if (submitBtn) {
            submitBtn.addEventListener('click', function () {
                var name = (inputName.value || '').trim();
                var text = (inputText.value || '').trim();
                if (!text) { inputText.focus(); return; }
                if (!name) name = '匿名';
                var list = load();
                list.push({ id: Date.now() + '', name: name, content: text, time: Date.now() });
                save(list);
                inputText.value = '';
                render();
            });
        }
    }

    function renderArchive(posts) {
        var groups = {};
        posts.forEach(function (p) {
            var d = new Date(p.date);
            if (isNaN(d.getTime())) return;
            var y = d.getFullYear();
            var m = d.getMonth() + 1;
            if (!groups[y]) groups[y] = {};
            if (!groups[y][m]) groups[y][m] = [];
            groups[y][m].push(p);
        });
        var years = Object.keys(groups).map(Number).sort(function (a, b) { return b - a; });
        var html = '';
        years.forEach(function (y) {
            var months = Object.keys(groups[y]).map(Number).sort(function (a, b) { return b - a; });
            html += '<div class="archive-group">';
            html += '<div class="archive-year">' + y + '</div>';
            months.forEach(function (m) {
                html += '<div class="archive-month">' + String(m).padStart(2, '0') + ' ' + t('blog.monthUnit') + '</div>';
                html += '<ul class="archive-list">';
                groups[y][m].forEach(function (p) {
                    var day = new Date(p.date).getDate();
                    html += '<li><a href="/blog-detail.html?slug=' + encodeURIComponent(p.slug) + '">' +
                        '<span class="archive-day">' + String(day).padStart(2, '0') + '</span>' +
                        '<span class="archive-title">' + escapeHtml(p.title) + '</span>' +
                        (p.tags && p.tags.length ? '<span class="archive-tags">' + p.tags.map(function (tg) { return escapeHtml(tg); }).join(' · ') + '</span>' : '') +
                        '</a></li>';
                });
                html += '</ul>';
            });
            html += '</div>';
        });
        return html;
    }

    function attachCardSpot() {
        document.querySelectorAll('.post-card').forEach(function (card) {
            card.addEventListener('mousemove', function (e) {
                var rect = card.getBoundingClientRect();
                card.style.setProperty('--mx', (e.clientX - rect.left) + 'px');
                card.style.setProperty('--my', (e.clientY - rect.top) + 'px');
            });
        });
    }

    function initLangSwitch() {
        var current = I ? I.getLang() : 'zh';
        document.querySelectorAll('[data-lang-switch]').forEach(function (btn) {
            btn.addEventListener('click', function (ev) {
                ev.preventDefault();
                var target = btn.getAttribute('data-lang-switch');
                if (I && target !== I.getLang()) {
                    I.setLang(target);
                    updateSwitchActive();
                    window.scrollTo({ top: 0, behavior: 'instant' });
                }
            });
        });
        updateSwitchActive();
    }

    function updateSwitchActive() {
        var current = I ? I.getLang() : 'zh';
        document.querySelectorAll('[data-lang-switch]').forEach(function (btn) {
            if (btn.getAttribute('data-lang-switch') === current) {
                btn.classList.add('on');
            } else {
                btn.classList.remove('on');
            }
        });
    }

    window.__onLangChange = function () {
        updateSwitchActive();
        if (typeof window.__refreshAllPostsLocale === 'function') {
            window.__refreshAllPostsLocale();
        } else if (typeof window.loadLatestPosts === 'function') {
            var container = document.getElementById('latest-posts');
            if (container && container.children.length) {
                window.loadLatestPosts(6);
            }
        }
    };

    function themeHues() {
        var cs = getComputedStyle(document.body);
        var h1 = parseInt(cs.getPropertyValue('--vortex-hue-1').trim(), 10) || 215;
        var h2 = parseInt(cs.getPropertyValue('--vortex-hue-2').trim(), 10) || 200;
        var h3 = parseInt(cs.getPropertyValue('--vortex-hue-3').trim(), 10) || 240;
        var base = [h1, h2, h3];
        var star = base[Math.floor(Math.random() * base.length)];
        var dust = base[Math.floor(Math.random() * base.length)];
        return { star: star, dust: dust };
    }

    function initParticles() {
        var canvas = document.getElementById('particles');
        if (!canvas) return;
        var ctx = canvas.getContext('2d');
        var W, H, particles = [];
        var mouse = { x: -9999, y: -9999 };

        function isSeason() {
        var t = document.body.getAttribute('data-theme');
        return t === 'spring' || t === 'summer' || t === 'autumn' || t === 'winter';
    }

    function isEmber() { return document.body.getAttribute('data-theme') === 'ember'; }

        function newEmberParticle(type, sources) {
            var src = sources[Math.floor(Math.random() * sources.length)];
            var angle = (Math.random() - 0.5) * 0.9 - Math.PI / 2;
            var speed;
            if (type === 'burst') {
                speed = Math.random() * 4.5 + 2.5;
            } else if (type === 'ember') {
                speed = Math.random() * 2.8 + 1.2;
            } else {
                speed = Math.random() * 0.8 + 0.3;
            }
            return {
                type: type,
                x: src.x + (Math.random() - 0.5) * src.spread,
                y: src.y + (Math.random() - 0.5) * src.spread * 0.4,
                r: type === 'burst' ? (Math.random() * 2.2 + 1.2) : (type === 'ember' ? (Math.random() * 2.0 + 0.8) : (Math.random() * 3.5 + 1.5)),
                vx: Math.cos(angle) * speed + (Math.random() - 0.5) * 0.5,
                vy: Math.sin(angle) * speed,
                alpha: type === 'burst' ? 1 : (type === 'ember' ? (Math.random() * 0.3 + 0.7) : (Math.random() * 0.3 + 0.5)),
                life: 0,
                maxLife: type === 'burst' ? (Math.random() * 0.35 + 0.45) : (type === 'ember' ? (Math.random() * 0.55 + 0.75) : (Math.random() * 0.8 + 1.2)),
                hue: 0,
                sat: 100,
                lightBase: 0,
                trail: []
            };
        }

        function updateEmberHue(p) {
            var t = p.life / p.maxLife;
            if (p.type === 'burst') {
                if (t < 0.25) { p.hue = 55; p.sat = 100; p.lightBase = 95; }
                else if (t < 0.55) { p.hue = 42; p.sat = 100; p.lightBase = 75; }
                else if (t < 0.80) { p.hue = 22; p.sat = 100; p.lightBase = 55; }
                else { p.hue = 8; p.sat = 85; p.lightBase = 35; }
            } else if (p.type === 'ember') {
                if (t < 0.3) { p.hue = 40; p.sat = 100; p.lightBase = 70; }
                else if (t < 0.65) { p.hue = 20; p.sat = 100; p.lightBase = 50; }
                else { p.hue = 5; p.sat = 75; p.lightBase = 32; }
            } else {
                p.hue = 20;
                p.sat = 35;
                p.lightBase = 35 - t * 8;
            }
        }

        function resize() {
            var dpr = Math.min(window.devicePixelRatio || 1, 2);
            W = window.innerWidth;
            H = window.innerHeight;
            canvas.width = W * dpr;
            canvas.height = H * dpr;
            canvas.style.width = W + 'px';
            canvas.style.height = H + 'px';
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            particles = [];
            if (isEmber()) {
                var sources = [
                    { x: W * 0.22, y: H - 4, spread: 60 },
                    { x: W * 0.50, y: H - 2, spread: 80 },
                    { x: W * 0.78, y: H - 4, spread: 55 }
                ];
                var burstCount = Math.min(40, Math.floor((W * H) / 50000));
                var emberCount = Math.min(50, Math.floor((W * H) / 40000));
                var ashCount = Math.min(20, Math.floor((W * H) / 80000));
                for (var i = 0; i < burstCount; i++) particles.push(newEmberParticle('burst', sources));
                for (var j = 0; j < emberCount; j++) particles.push(newEmberParticle('ember', sources));
                for (var k = 0; k < ashCount; k++) particles.push(newEmberParticle('ash', sources));
                particles._sources = sources;
            } else if (isSeason()) {
                var season = document.body.getAttribute('data-theme');
                var sCount;
                if (season === 'spring') sCount = Math.min(30, Math.floor((W * H) / 44000));
                else if (season === 'summer') sCount = Math.min(20, Math.floor((W * H) / 70000));
                else if (season === 'autumn') sCount = Math.min(28, Math.floor((W * H) / 48000));
                else sCount = Math.min(40, Math.floor((W * H) / 32000));
                for (var i = 0; i < sCount; i++) particles.push(newSeasonParticle(season, true));
            } else {
                var count = Math.min(50, Math.floor((W * H) / 40000));
                var hues = themeHues();
                for (var i = 0; i < count; i++) {
                    var isStar = Math.random() > 0.68;
                    particles.push({
                        x: Math.random() * W,
                        y: Math.random() * H,
                        r: isStar ? Math.random() * 2.4 + 1.3 : Math.random() * 1.3 + 0.4,
                        vx: (Math.random() - 0.5) * 0.09,
                        vy: (Math.random() - 0.5) * 0.09,
                        alpha: isStar ? Math.random() * 0.55 + 0.38 : Math.random() * 0.38 + 0.10,
                        hue: isStar ? hues.star : hues.dust,
                        star: isStar,
                        twinkle: Math.random() * Math.PI * 2
                    });
                }
            }
        }

        function drawEmber() {
            var sources = particles._sources || [{ x: W / 2, y: H, spread: 80 }];
            ctx.globalCompositeOperation = 'source-over';
            ctx.fillStyle = 'rgba(30, 16, 10, 0.18)';
            ctx.fillRect(0, 0, W, H);
            ctx.globalCompositeOperation = 'lighter';

            for (var i = 0; i < particles.length; i++) {
                var p = particles[i];
                p.life += 0.016;

                if (p.type === 'burst') {
                    p.vx += (Math.random() - 0.5) * 0.12;
                    p.vy -= 0.08;
                    p.vx *= 0.97;
                    p.vy *= 0.96;
                } else if (p.type === 'ember') {
                    p.vx += (Math.random() - 0.5) * 0.06;
                    p.vy -= 0.03;
                    p.vx *= 0.985;
                    p.vy *= 0.98;
                } else {
                    p.vx += (Math.random() - 0.5) * 0.03;
                    p.vx *= 0.99;
                    p.vy -= 0.012;
                    p.vy *= 0.995;
                }

                p.x += p.vx;
                p.y += p.vy;
                updateEmberHue(p);

                if (p.trail === undefined) p.trail = [];
                if (p.type !== 'ash') {
                    p.trail.push({ x: p.x, y: p.y, life: p.life });
                    if (p.trail.length > (p.type === 'burst' ? 8 : 5)) p.trail.shift();
                }

                var dead = p.life >= p.maxLife || p.y < -20 || p.x < -80 || p.x > W + 80;
                if (dead) {
                    var src = sources[Math.floor(Math.random() * sources.length)];
                    p.x = src.x + (Math.random() - 0.5) * src.spread;
                    p.y = src.y + (Math.random() - 0.5) * src.spread * 0.4;
                    p.life = 0;
                    p.trail = [];
                    var angle = (Math.random() - 0.5) * 0.9 - Math.PI / 2;
                    if (p.type === 'burst') {
                        var s = Math.random() * 4.5 + 2.5;
                        p.vx = Math.cos(angle) * s + (Math.random() - 0.5) * 0.5;
                        p.vy = Math.sin(angle) * s;
                        p.maxLife = Math.random() * 0.35 + 0.45;
                        p.alpha = 1;
                    } else if (p.type === 'ember') {
                        var s2 = Math.random() * 2.8 + 1.2;
                        p.vx = Math.cos(angle) * s2 + (Math.random() - 0.5) * 0.3;
                        p.vy = Math.sin(angle) * s2;
                        p.maxLife = Math.random() * 0.55 + 0.75;
                        p.alpha = Math.random() * 0.3 + 0.7;
                    } else {
                        var s3 = Math.random() * 0.8 + 0.3;
                        p.vx = (Math.random() - 0.5) * 0.5;
                        p.vy = -s3;
                        p.maxLife = Math.random() * 0.8 + 1.2;
                        p.alpha = Math.random() * 0.3 + 0.5;
                    }
                    continue;
                }

                var t = p.life / p.maxLife;
                var fade = Math.pow(1 - t, 1.4);
                var alpha = p.alpha * fade;

                if (p.trail.length > 1 && p.type !== 'ash') {
                    var trailR = p.r * 0.6;
                    for (var ti = 0; ti < p.trail.length; ti++) {
                        var tp = p.trail[ti];
                        var trailAlpha = alpha * (ti / p.trail.length) * 0.35;
                        if (trailAlpha < 0.02) continue;
                        var tg = ctx.createRadialGradient(tp.x, tp.y, 0, tp.x, tp.y, trailR * 3);
                        tg.addColorStop(0, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase + 15) + '%, ' + trailAlpha + ')');
                        tg.addColorStop(1, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase - 5) + '%, 0)');
                        ctx.beginPath();
                        ctx.arc(tp.x, tp.y, trailR * 3, 0, Math.PI * 2);
                        ctx.fillStyle = tg;
                        ctx.fill();
                    }
                }

                if (p.type === 'ash') {
                    var ashG = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 2.5);
                    ashG.addColorStop(0, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + p.lightBase + '%, ' + (alpha * 0.6) + ')');
                    ashG.addColorStop(1, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase - 8) + '%, 0)');
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r * 2.5, 0, Math.PI * 2);
                    ctx.fillStyle = ashG;
                    ctx.fill();
                    continue;
                }

                var haloR = p.r * (p.type === 'burst' ? 8 : 6);
                var innerAlpha = alpha * (p.type === 'burst' ? 1 : 0.85);
                var midAlpha = alpha * (p.type === 'burst' ? 0.4 : 0.35);
                var outerAlpha = alpha * (p.type === 'burst' ? 0.15 : 0.12);
                var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, haloR);
                g.addColorStop(0, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase + 18) + '%, ' + innerAlpha + ')');
                g.addColorStop(0.3, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase + 5) + '%, ' + midAlpha + ')');
                g.addColorStop(0.7, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase - 8) + '%, ' + outerAlpha + ')');
                g.addColorStop(1, 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase - 18) + '%, 0)');
                ctx.beginPath();
                ctx.arc(p.x, p.y, haloR, 0, Math.PI * 2);
                ctx.fillStyle = g;
                ctx.fill();

                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fillStyle = 'hsla(' + p.hue + ', ' + p.sat + '%, ' + (p.lightBase + 22) + '%, ' + (alpha * 0.98) + ')';
                ctx.fill();
            }
            ctx.globalCompositeOperation = 'source-over';
        }

        function drawStars() {
            for (var i = 0; i < particles.length; i++) {
                var p = particles[i];
                var dx = p.x - mouse.x;
                var dy = p.y - mouse.y;
                var dist = Math.sqrt(dx * dx + dy * dy);
                if (dist < 150 && dist > 0.1) {
                    var force = (150 - dist) / 150 * 0.28;
                    p.vx += (dx / dist) * force;
                    p.vy += (dy / dist) * force;
                }
                p.vx *= 0.985;
                p.vy *= 0.985;
                p.vx += (Math.random() - 0.5) * 0.005;
                p.vy += (Math.random() - 0.5) * 0.005;
                p.x += p.vx;
                p.y += p.vy;
                if (p.x < -12) p.x = W + 12;
                if (p.x > W + 12) p.x = -12;
                if (p.y < -12) p.y = H + 12;
                if (p.y > H + 12) p.y = -12;
                var alpha = p.alpha;
                if (p.star) {
                    p.twinkle += 0.018;
                    alpha = p.alpha * (0.72 + 0.28 * Math.sin(p.twinkle));
                }
                if (p.star) {
                    var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 7);
                    g.addColorStop(0, 'hsla(' + p.hue + ', 95%, 72%, ' + (alpha * 0.85) + ')');
                    g.addColorStop(0.4, 'hsla(' + p.hue + ', 95%, 68%, ' + (alpha * 0.25) + ')');
                    g.addColorStop(1, 'hsla(' + p.hue + ', 95%, 68%, 0)');
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r * 7, 0, Math.PI * 2);
                    ctx.fillStyle = g;
                    ctx.fill();
                }
                ctx.beginPath();
                ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                ctx.fillStyle = 'hsla(' + p.hue + ', 90%, ' + (p.star ? 74 : 64) + '%, ' + alpha + ')';
                ctx.fill();
            }
        }

        function newSeasonParticle(season, randomY) {
            var p = { season: season };
            if (season === 'spring') {
                p.type = 'petal';
                p.x = Math.random() * W;
                p.y = randomY ? Math.random() * H : -10 - Math.random() * 40;
                p.vx = (Math.random() - 0.5) * 0.6;
                p.vy = Math.random() * 0.8 + 0.4;
                p.r = Math.random() * 4 + 3;
                p.rot = Math.random() * Math.PI * 2;
                p.rotSpeed = (Math.random() - 0.5) * 0.04;
                p.hue = Math.random() < 0.6 ? (Math.random() * 20 + 330) : (Math.random() < 0.5 ? 30 : 95);
                p.alpha = Math.random() * 0.4 + 0.6;
                p.wobble = Math.random() * Math.PI * 2;
                p.wobbleSpeed = Math.random() * 0.03 + 0.02;
                p.sway = Math.random() * 0.4 + 0.2;
            } else if (season === 'summer') {
                p.type = 'firefly';
                p.x = Math.random() * W;
                p.y = Math.random() * H;
                p.vx = (Math.random() - 0.5) * 0.3;
                p.vy = (Math.random() - 0.5) * 0.3;
                p.r = Math.random() * 1.5 + 1;
                p.hue = Math.random() * 30 + 50;
                p.alpha = Math.random() * 0.3 + 0.5;
                p.flicker = Math.random() * Math.PI * 2;
                p.flickerSpeed = Math.random() * 0.08 + 0.04;
                p.targetX = p.x;
                p.targetY = p.y;
                p.changeTarget = 0;
            } else if (season === 'autumn') {
                p.type = 'leaf';
                p.x = Math.random() * W;
                p.y = randomY ? Math.random() * H : -10 - Math.random() * 40;
                p.vx = Math.random() * 0.6 + 0.3;
                p.vy = Math.random() * 1.2 + 0.6;
                p.r = Math.random() * 4 + 3;
                p.rot = Math.random() * Math.PI * 2;
                p.rotSpeed = (Math.random() - 0.5) * 0.06;
                p.hue = Math.random() < 0.4 ? (Math.random() * 25 + 5) : (Math.random() < 0.5 ? (Math.random() * 35 + 25) : (Math.random() * 30 + 40));
                p.sat = Math.random() * 20 + 65;
                p.light = Math.random() * 20 + 35;
                p.alpha = Math.random() * 0.3 + 0.7;
                p.wobble = Math.random() * Math.PI * 2;
                p.wobbleSpeed = Math.random() * 0.04 + 0.02;
                p.sway = Math.random() * 0.6 + 0.3;
            } else {
                p.type = 'snow';
                p.x = Math.random() * W;
                p.y = randomY ? Math.random() * H : -10 - Math.random() * 60;
                p.vx = (Math.random() - 0.5) * 0.3;
                p.vy = Math.random() * 1.2 + 0.4;
                p.r = Math.random() * 2.5 + 1.2;
                p.alpha = Math.random() * 0.4 + 0.6;
                p.hue = 210;
                p.wobble = Math.random() * Math.PI * 2;
                p.wobbleSpeed = Math.random() * 0.04 + 0.02;
                p.sway = Math.random() * 0.8 + 0.4;
            }
            return p;
        }

        function drawSeason() {
            for (var i = 0; i < particles.length; i++) {
                var p = particles[i];

                if (p.type === 'petal') {
                    p.wobble += p.wobbleSpeed;
                    p.x += p.vx + Math.sin(p.wobble) * p.sway;
                    p.y += p.vy;
                    p.rot += p.rotSpeed;
                    if (p.y > H + 20 || p.x < -30 || p.x > W + 30) {
                        Object.assign(p, newSeasonParticle('spring', false));
                    }
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.rotate(p.rot);
                    ctx.globalAlpha = p.alpha;
                    ctx.fillStyle = 'hsl(' + p.hue + ', 75%, 82%)';
                    ctx.beginPath();
                    ctx.ellipse(0, 0, p.r, p.r * 1.7, 0, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.globalAlpha = p.alpha * 0.5;
                    ctx.fillStyle = 'hsl(' + p.hue + ', 75%, 90%)';
                    ctx.beginPath();
                    ctx.ellipse(-p.r * 0.2, -p.r * 0.3, p.r * 0.5, p.r * 0.8, 0, 0, Math.PI * 2);
                    ctx.fill();
                    ctx.restore();
                } else if (p.type === 'firefly') {
                    p.changeTarget++;
                    if (p.changeTarget > 60 + Math.random() * 80) {
                        p.targetX = p.x + (Math.random() - 0.5) * 120;
                        p.targetY = p.y + (Math.random() - 0.5) * 120;
                        p.changeTarget = 0;
                    }
                    var dxf = p.targetX - p.x;
                    var dyf = p.targetY - p.y;
                    var distf = Math.sqrt(dxf * dxf + dyf * dyf) || 1;
                    p.vx += (dxf / distf) * 0.015;
                    p.vy += (dyf / distf) * 0.015;
                    p.vx *= 0.96;
                    p.vy *= 0.96;
                    p.x += p.vx;
                    p.y += p.vy;
                    if (p.x < 0) p.x = W;
                    if (p.x > W) p.x = 0;
                    if (p.y < 0) p.y = H;
                    if (p.y > H) p.y = 0;
                    p.flicker += p.flickerSpeed;
                    var glowAlpha = p.alpha * (0.5 + 0.5 * Math.sin(p.flicker));
                    var g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 10);
                    g.addColorStop(0, 'hsla(' + p.hue + ', 95%, 75%, ' + (glowAlpha * 0.9) + ')');
                    g.addColorStop(0.3, 'hsla(' + p.hue + ', 95%, 65%, ' + (glowAlpha * 0.3) + ')');
                    g.addColorStop(1, 'hsla(' + p.hue + ', 95%, 65%, 0)');
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r * 10, 0, Math.PI * 2);
                    ctx.fillStyle = g;
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                    ctx.fillStyle = 'hsla(' + p.hue + ', 100%, 88%, ' + glowAlpha + ')';
                    ctx.fill();
                } else if (p.type === 'leaf') {
                    p.wobble += p.wobbleSpeed;
                    p.x += p.vx + Math.sin(p.wobble) * p.sway;
                    p.y += p.vy;
                    p.rot += p.rotSpeed;
                    if (p.y > H + 20 || p.x < -30 || p.x > W + 30) {
                        Object.assign(p, newSeasonParticle('autumn', false));
                    }
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.rotate(p.rot);
                    ctx.globalAlpha = p.alpha;
                    ctx.fillStyle = 'hsl(' + p.hue + ', ' + p.sat + '%, ' + p.light + '%)';
                    ctx.beginPath();
                    ctx.moveTo(0, -p.r * 1.5);
                    ctx.quadraticCurveTo(p.r, -p.r * 0.5, p.r * 0.6, p.r);
                    ctx.quadraticCurveTo(0, p.r * 0.5, -p.r * 0.6, p.r);
                    ctx.quadraticCurveTo(-p.r, -p.r * 0.5, 0, -p.r * 1.5);
                    ctx.fill();
                    ctx.strokeStyle = 'hsl(' + (p.hue + 10) + ', ' + p.sat + '%, ' + (p.light - 15) + '%)';
                    ctx.lineWidth = 0.8;
                    ctx.beginPath();
                    ctx.moveTo(0, -p.r * 1.5);
                    ctx.lineTo(0, p.r);
                    ctx.stroke();
                    ctx.restore();
                } else {
                    p.wobble += p.wobbleSpeed;
                    p.x += p.vx + Math.sin(p.wobble) * p.sway;
                    p.y += p.vy;
                    if (p.y > H + 10) {
                        Object.assign(p, newSeasonParticle('winter', false));
                    }
                    var sg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 4);
                    sg.addColorStop(0, 'hsla(210, 70%, 95%, ' + p.alpha + ')');
                    sg.addColorStop(1, 'hsla(210, 70%, 95%, 0)');
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r * 4, 0, Math.PI * 2);
                    ctx.fillStyle = sg;
                    ctx.fill();
                    ctx.beginPath();
                    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
                    ctx.fillStyle = 'hsla(210, 70%, 95%, ' + (p.alpha * 0.9) + ')';
                    ctx.fill();
                }
            }
        }

        var rafId = null;
        var running = true;

        function draw() {
            if (!running) return;
            ctx.clearRect(0, 0, W, H);
            if (isEmber()) {
                drawEmber();
            } else if (isSeason()) {
                drawSeason();
            } else {
                drawStars();
            }
            rafId = requestAnimationFrame(draw);
        }

        function onVisibility() {
            if (document.hidden) {
                running = false;
                if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
            } else if (!running) {
                running = true;
                rafId = requestAnimationFrame(draw);
            }
        }

        window.addEventListener('resize', resize);
        window.addEventListener('mousemove', function (e) {
            mouse.x = e.clientX;
            mouse.y = e.clientY;
        });
        window.addEventListener('mouseleave', function () {
            mouse.x = -9999;
            mouse.y = -9999;
        });
        document.addEventListener('visibilitychange', onVisibility);
        resize();
        draw();
    }

    function initGlowParallax() {
        var glow1 = document.querySelector('.glow-1');
        var glow2 = document.querySelector('.glow-2');
        if (!glow1) return;
        var rx = 0, ry = 0, pending = false;
        window.addEventListener('mousemove', function (e) {
            rx = (e.clientX / window.innerWidth - 0.5) * 2;
            ry = (e.clientY / window.innerHeight - 0.5) * 2;
            if (!pending) {
                pending = true;
                requestAnimationFrame(function () {
                    glow1.style.transform = 'translate(' + (rx * 24) + 'px, ' + (ry * 24) + 'px)';
                    if (glow2) glow2.style.transform = 'translate(' + (rx * -30) + 'px, ' + (ry * -30) + 'px)';
                    pending = false;
                });
            }
        });
    }

    function initReveal() {
        var els = document.querySelectorAll('.reveal');
        if (!els.length) return;
        var observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('visible');
                    observer.unobserve(entry.target);
                }
            });
        }, { threshold: 0.12 });
        els.forEach(function (el) { observer.observe(el); });
    }

    function initTheme() {
        var SEASON_IMAGES = {
            spring: ['春1.avif', '春2.avif'],
            summer: ['夏1.avif', '夏2.avif', '夏3.avif'],
            autumn: ['秋1.avif', '秋2.avif', '秋3.avif', '秋4.avif', '秋5.avif'],
            winter: ['冬.avif', '冬2.avif', '冬3.avif', '冬4.avif', '冬5.avif']
        };
        var SEASON_PATH = '/public/seasons/';
        var SEASON_KEYS = ['spring', 'summer', 'autumn', 'winter'];

        var saved = localStorage.getItem('theme');
        var savedBg = localStorage.getItem('seasonBg');
        var validThemes = ['ember', 'golden', 'spring', 'summer', 'autumn', 'winter'];
        if (validThemes.indexOf(saved) >= 0) {
            document.body.setAttribute('data-theme', saved);
        }

        var THEMES = [
            { key: null,    label: '钴蓝星空', short: '钴蓝', thumb: { type: 'grad', value: 'radial-gradient(circle at 30% 20%, #3a4a7a, #1a2040 50%, #0a0e25)' } },
            { key: 'ember', label: '火焰',     short: '火焰', thumb: { type: 'grad', value: 'radial-gradient(circle at 60% 70%, #ff6020, #c03010 45%, #200808)' } },
            { key: 'golden',label: '金色',     short: '金色', thumb: { type: 'grad', value: 'radial-gradient(circle at 50% 40%, #e8c860, #b08028 55%, #3a2808)' } },
            { key: 'spring',label: '春',       short: '春',   thumb: { type: 'img',  value: SEASON_PATH + SEASON_IMAGES.spring[0] }, seasonImages: SEASON_IMAGES.spring },
            { key: 'summer',label: '夏',       short: '夏',   thumb: { type: 'img',  value: SEASON_PATH + SEASON_IMAGES.summer[0] }, seasonImages: SEASON_IMAGES.summer },
            { key: 'autumn',label: '秋',       short: '秋',   thumb: { type: 'img',  value: SEASON_PATH + SEASON_IMAGES.autumn[0] }, seasonImages: SEASON_IMAGES.autumn },
            { key: 'winter',label: '冬',       short: '冬',   thumb: { type: 'img',  value: SEASON_PATH + SEASON_IMAGES.winter[0] }, seasonImages: SEASON_IMAGES.winter }
        ];

        var btn = document.getElementById('theme-toggle');
        if (!btn) return;

        var currentKey = document.body.getAttribute('data-theme');

        var wrapper = document.createElement('div');
        wrapper.className = 'theme-selector';
        btn.parentNode.insertBefore(wrapper, btn);
        wrapper.appendChild(btn);

        function encUrl(p) { return encodeURI(p); }

        var dropdown = document.createElement('div');
        dropdown.className = 'theme-dropdown';
        THEMES.forEach(function (t) {
            var opt = document.createElement('div');
            opt.className = 'theme-option';
            opt.setAttribute('data-theme', t.key == null ? '' : t.key);
            var thumbStyle = t.thumb.type === 'img'
                ? "background-image:url('" + encUrl(t.thumb.value) + "')"
                : 'background:' + t.thumb.value;
            opt.innerHTML = '<span class="theme-option-thumb" style="' + thumbStyle + '"></span><span class="theme-option-label">' + t.label + '</span>' +
                (t.seasonImages ? '<span class="theme-arrow">›</span>' : '<span class="dot"></span>');
            dropdown.appendChild(opt);

            if (t.seasonImages) {
                var sub = document.createElement('div');
                sub.className = 'theme-season-sub';
                t.seasonImages.forEach(function (imgName) {
                    var url = encUrl(SEASON_PATH + imgName);
                    var subOpt = document.createElement('div');
                    subOpt.className = 'theme-option theme-season-thumb';
                    subOpt.setAttribute('data-season-img', imgName);
                    subOpt.innerHTML = "<span class=\"theme-option-thumb\" style=\"background-image:url('" + url + "')\"></span>" +
                        '<span class="theme-option-label">' + imgName.replace(/\.[^.]+$/, '') + '</span><span class="dot"></span>';
                    sub.appendChild(subOpt);
                });
                dropdown.appendChild(sub);
            }
        });
        wrapper.appendChild(dropdown);

        function getMeta(key) {
            for (var i = 0; i < THEMES.length; i++) if (THEMES[i].key === key) return THEMES[i];
            return THEMES[0];
        }

        function getSeasonBgKey(themeKey, imgName) {
            var meta = getMeta(themeKey);
            if (!meta.seasonImages) return null;
            return SEASON_PATH + imgName;
        }

        function applyBtnText(key, imgName) {
            if (SEASON_KEYS.indexOf(key) >= 0 && imgName) {
                var url = encUrl(SEASON_PATH + imgName);
                btn.style.backgroundImage = '';
                btn.style.background = 'url("' + url + '") center/cover no-repeat';
                btn.textContent = '';
            } else {
                var meta = getMeta(key);
                if (meta.thumb.type === 'img') {
                    btn.style.backgroundImage = '';
                    btn.style.background = 'url("' + encUrl(meta.thumb.value) + '") center/cover no-repeat';
                    btn.textContent = '';
                } else {
                    btn.style.backgroundImage = '';
                    btn.style.background = '';
                    btn.textContent = meta.short;
                }
            }
        }

        function setSeasonBackground(imgName) {
            if (imgName) {
                var url = encUrl(SEASON_PATH + imgName);
                document.body.style.setProperty('background', 'url("' + url + '") center/cover fixed no-repeat', 'important');
                document.body.setAttribute('data-season-img', imgName);
            } else {
                document.body.style.removeProperty('background');
                document.body.removeAttribute('data-season-img');
            }
        }

        function clearSeasonBackground() {
            document.body.style.removeProperty('background');
            document.body.removeAttribute('data-season-img');
        }

        function applyTheme(key, imgName) {
            if (key) {
                document.body.setAttribute('data-theme', key);
                localStorage.setItem('theme', key);
            } else {
                document.body.removeAttribute('data-theme');
                localStorage.removeItem('theme');
            }

            if (SEASON_KEYS.indexOf(key) >= 0) {
                var useImg = imgName;
                if (!useImg) {
                    var savedSub = localStorage.getItem('seasonBg');
                    var meta = getMeta(key);
                    if (savedSub && meta.seasonImages.indexOf(savedSub) >= 0) {
                        useImg = savedSub;
                    } else {
                        useImg = meta.seasonImages[0];
                    }
                }
                localStorage.setItem('seasonBg', useImg);
                setSeasonBackground(useImg);
            } else {
                localStorage.removeItem('seasonBg');
                clearSeasonBackground();
            }

            var meta = getMeta(key);
            btn.title = '当前：' + meta.label;
            applyBtnText(key, SEASON_KEYS.indexOf(key) >= 0 ? (imgName || localStorage.getItem('seasonBg')) : null);

            dropdown.querySelectorAll('.theme-option').forEach(function (o) {
                var k = o.getAttribute('data-theme');
                var si = o.getAttribute('data-season-img');
                if (k !== null) {
                    o.classList.toggle('active', k === (key || ''));
                } else if (si !== null) {
                    var curKey = document.body.getAttribute('data-theme');
                    var curImg = document.body.getAttribute('data-season-img');
                    o.classList.toggle('active', curKey && curImg && si === curImg && SEASON_KEYS.indexOf(curKey) >= 0);
                }
            });

            dropdown.querySelectorAll('.theme-season-sub').forEach(function (sub) {
                var parentOpt = sub.previousElementSibling;
                var pk = parentOpt.getAttribute('data-theme');
                sub.classList.toggle('open', pk === key);
            });

            var canvas = document.getElementById('particles');
            if (canvas) {
                window.dispatchEvent(new Event('resize'));
            }
        }

        applyTheme(currentKey, savedBg);

        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            dropdown.classList.toggle('open');
        });

        dropdown.addEventListener('click', function (e) {
            var seasonSubOpt = e.target.closest('.theme-season-thumb');
            if (seasonSubOpt) {
                var parentSub = seasonSubOpt.closest('.theme-season-sub');
                var parentOpt = parentSub.previousElementSibling;
                var themeKey = parentOpt.getAttribute('data-theme') || null;
                var imgName = seasonSubOpt.getAttribute('data-season-img');
                applyTheme(themeKey, imgName);
                dropdown.classList.remove('open');
                return;
            }

            var opt = e.target.closest('.theme-option');
            if (!opt) return;
            if (opt.classList.contains('theme-season-thumb')) return;
            var key = opt.getAttribute('data-theme') || null;

            var meta = getMeta(key);
            if (meta && meta.seasonImages) {
                var sub = opt.nextElementSibling;
                var anyOpen = false;
                dropdown.querySelectorAll('.theme-season-sub').forEach(function (s) {
                    if (s.classList.contains('open')) { anyOpen = true; s.classList.remove('open'); }
                });
                if (sub && sub.classList.contains('theme-season-sub') && !sub.classList.contains('open')) {
                    sub.classList.add('open');
                    anyOpen = true;
                }
                if (anyOpen) e.stopPropagation();
                return;
            }

            applyTheme(key);
            dropdown.classList.remove('open');
        });

        document.addEventListener('click', function (e) {
            if (!wrapper.contains(e.target)) {
                dropdown.classList.remove('open');
                dropdown.querySelectorAll('.theme-season-sub').forEach(function (s) {
                    s.classList.remove('open');
                });
            }
        });
    }

    document.addEventListener('DOMContentLoaded', function () {
        initTheme();
        if (I) I.applyToDOM();
        initLangSwitch();
        initParticles();
        initGlowParallax();
        setTimeout(initReveal, 300);
    });
})();