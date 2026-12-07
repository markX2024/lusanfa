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
            var res = await fetch('posts/index.json');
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
        var html = '<a href="blog-detail.html?slug=' + encodeURIComponent(post.slug) + '" class="post-card">' +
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
        var emptyState = document.getElementById('empty-state');
        var searchInput = document.getElementById('search-input');
        var tagFilter = document.getElementById('tag-filter');
        if (!container) return;

        var allPosts = await loadPosts();
        cachedPosts = allPosts;
        if (allPosts.length === 0) {
            container.style.display = 'none';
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

        function render(filtered) {
            CARD_IDX = 0;
            container.innerHTML = filtered.map(createPostCard).join('');
            attachCardSpot();
        }

        render(allPosts);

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
            render(filtered);
        }

        if (searchInput) searchInput.addEventListener('input', doFilter);
        if (tagFilter) tagFilter.addEventListener('change', doFilter);

        window.__refreshAllPostsLocale = function () {
            updateTagFilter();
            doFilter();
        };
    };

    window.loadArticle = async function (slug) {
        var container = document.getElementById('article-container');
        if (!container) return;
        try {
            var res = await fetch('posts/index.json');
            if (!res.ok) throw new Error('index not found');
            var index = await res.json();
            var meta = index.find(function (p) { return p.slug === slug; });
            if (!meta) { container.innerHTML = '<p class="loading">' + escapeHtml(t('detail.notFound')) + '</p>'; return; }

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

            var dateStr = formatDate(meta.date);
            var tagsHtml = (meta.tags || []).map(function (tg) {
                return '<span class="tag">' + escapeHtml(tg) + '</span>';
            }).join('');

            container.innerHTML =
                '<h1 class="article-title">' + escapeHtml(meta.title) + '</h1>' +
                '<div class="article-meta">' + dateStr + (tagsHtml ? ' · ' + tagsHtml : '') + '</div>' +
                '<div class="article-content">' + markedLib.parse(meta.content || '') + '</div>';
            document.title = meta.title + t('common.articleSuffix');
        } catch (e) {
            container.innerHTML = '<p class="loading">' + escapeHtml(t('detail.loadFailed') + e.message) + '</p>';
        }
    };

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

    function initParticles() {
        var canvas = document.getElementById('particles');
        if (!canvas) return;
        var ctx = canvas.getContext('2d');
        var W, H, particles = [];
        var mouse = { x: -9999, y: -9999 };

        function resize() {
            W = canvas.width = window.innerWidth;
            H = canvas.height = window.innerHeight;
            var count = Math.min(120, Math.floor((W * H) / 19000));
            particles = [];
            for (var i = 0; i < count; i++) {
                var isStar = Math.random() > 0.68;
                particles.push({
                    x: Math.random() * W,
                    y: Math.random() * H,
                    r: isStar ? Math.random() * 2.4 + 1.3 : Math.random() * 1.3 + 0.4,
                    vx: (Math.random() - 0.5) * 0.09,
                    vy: (Math.random() - 0.5) * 0.09,
                    alpha: isStar ? Math.random() * 0.55 + 0.38 : Math.random() * 0.38 + 0.10,
                    hue: isStar ? 46 : 208,
                    star: isStar,
                    twinkle: Math.random() * Math.PI * 2
                });
            }
        }

        function draw() {
            ctx.clearRect(0, 0, W, H);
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

    document.addEventListener('DOMContentLoaded', function () {
        if (I) I.applyToDOM();
        initLangSwitch();
        initParticles();
        initGlowParallax();
        setTimeout(initReveal, 300);
    });
})();