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
        if (!container) return;

        var allPosts = await loadPosts();
        cachedPosts = allPosts;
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

        function renderCards(filtered) {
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
                return mk && mt;
            });
            if (currentView === 'archive') {
                renderArchiveView(filtered);
            } else {
                renderCards(filtered);
            }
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
            W = canvas.width = window.innerWidth;
            H = canvas.height = window.innerHeight;
            particles = [];
            if (isEmber()) {
                var sources = [
                    { x: W * 0.22, y: H - 4, spread: 60 },
                    { x: W * 0.50, y: H - 2, spread: 80 },
                    { x: W * 0.78, y: H - 4, spread: 55 }
                ];
                var burstCount = Math.min(100, Math.floor((W * H) / 20000));
                var emberCount = Math.min(120, Math.floor((W * H) / 16000));
                var ashCount = Math.min(50, Math.floor((W * H) / 36000));
                for (var i = 0; i < burstCount; i++) particles.push(newEmberParticle('burst', sources));
                for (var j = 0; j < emberCount; j++) particles.push(newEmberParticle('ember', sources));
                for (var k = 0; k < ashCount; k++) particles.push(newEmberParticle('ash', sources));
                particles._sources = sources;
            } else {
                var count = Math.min(120, Math.floor((W * H) / 19000));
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

        function draw() {
            ctx.clearRect(0, 0, W, H);
            if (isEmber()) {
                drawEmber();
            } else {
                drawStars();
            }
            requestAnimationFrame(draw);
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
        resize();
        draw();
    }

    function initGlowParallax() {
        var glow1 = document.querySelector('.glow-1');
        var glow2 = document.querySelector('.glow-2');
        if (!glow1) return;
        window.addEventListener('mousemove', function (e) {
            var rx = (e.clientX / window.innerWidth - 0.5) * 2;
            var ry = (e.clientY / window.innerHeight - 0.5) * 2;
            glow1.style.transform = 'translate(' + (rx * 24) + 'px, ' + (ry * 24) + 'px)';
            if (glow2) glow2.style.transform = 'translate(' + (rx * -30) + 'px, ' + (ry * -30) + 'px)';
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
        var saved = localStorage.getItem('theme');
        if (saved === 'ember' || saved === 'golden') {
            document.body.setAttribute('data-theme', saved);
        }

        var THEMES = [null, 'ember', 'golden'];
        var ICONS = { null: '🔥', 'ember': '⭐', 'golden': '❄' };
        var LABELS = { null: '钴蓝星空', 'ember': '火焰', 'golden': '金色' };

        var btn = document.getElementById('theme-toggle');
        if (btn) {
            var current = document.body.getAttribute('data-theme');
            btn.textContent = ICONS[current] || '🔥';
            btn.title = '当前：' + LABELS[current] + '，点击切换';
            btn.addEventListener('click', function () {
                var curIdx = THEMES.indexOf(document.body.getAttribute('data-theme'));
                var next = THEMES[(curIdx + 1) % THEMES.length];
                if (next) {
                    document.body.setAttribute('data-theme', next);
                    localStorage.setItem('theme', next);
                } else {
                    document.body.removeAttribute('data-theme');
                    localStorage.removeItem('theme');
                }
                btn.textContent = ICONS[next] || '🔥';
                btn.title = '当前：' + LABELS[next] + '，点击切换';
                var canvas = document.getElementById('particles');
                if (canvas) {
                    var event = new Event('resize');
                    window.dispatchEvent(event);
                }
            });
        }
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