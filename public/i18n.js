(function (global) {
    var DICT = {
        nav: {
            home:   { zh: '首页', en: 'Home' },
            blog:   { zh: '博客', en: 'Blog' },
            about:  { zh: '关于', en: 'About' }
        },
        hero: {
            tag:           { zh: '开发者 · 写作者 · 探索者', en: 'Developer · Writer · Explorer' },
            line1:         { zh: '总有一天你会离开', en: "One day you'll leave" },
            line2:         { zh: '将这世界抛在身后', en: 'this world behind' },
            line3:         { zh: '所以活出值得铭记的人生', en: 'So live a life you will remember' },
            sub:           { zh: '记录技术思考、项目拆解与生活中的灵光乍现。',
                             en: 'Notes on engineering, product craft and everyday sparks.' },
            readBlog:      { zh: '阅读博客', en: 'Read Blog' },
            aboutMe:       { zh: '关于我', en: 'About Me' },
            scroll:        { zh: '滚动', en: 'Scroll' },
            since:         { zh: '始于 2024', en: 'Since 2024' }
        },
        home: {
            latestWriting: { zh: '最新文章', en: 'Latest Writing' },
            viewAll:       { zh: '查看全部文章', en: 'View All Posts' }
        },
        blog: {
            heroTag:       { zh: '全部文章', en: 'All Posts' },
            browse:        { zh: '浏览', en: 'Browse' },
            searchPh:      { zh: '搜索文章...', en: 'Search posts...' },
            allTags:       { zh: '全部标签', en: 'All Tags' },
            noPosts:       { zh: '暂无文章', en: 'No posts yet' },
            createHint:    { zh: '在本地运行 <code>npm run dev</code> 创建第一篇文章',
                             en: 'Run <code>npm run dev</code> locally to create your first post' },
            viewCards:     { zh: '卡片', en: 'Cards' },
            viewArchive:   { zh: '归档', en: 'Archive' },
            monthUnit:     { zh: '月', en: '' }
        },
        detail: {
            backBlog:      { zh: '← 返回博客', en: '← Back to Blog' },
            noArticle:     { zh: '未指定文章', en: 'No article specified' },
            notFound:      { zh: '文章未找到', en: 'Article not found' },
            loadFailed:    { zh: '加载失败: ', en: 'Load failed: ' },
            toc:           { zh: '目录', en: 'Contents' },
            summary:       { zh: '摘要', en: 'Summary' },
            readMin:       { zh: '分钟阅读', en: 'min read' },
            prev:          { zh: '上一篇', en: 'Prev' },
            next:          { zh: '下一篇', en: 'Next' }
        },
        comment: {
            title:         { zh: '评论', en: 'Comments' },
            empty:         { zh: '还没有评论，来发表第一条吧', en: 'Be the first to comment' },
            namePh:        { zh: '你的名字（默认匿名）', en: 'Your name (anonymous)' },
            textPh:        { zh: '写下你的想法...', en: 'Share your thoughts...' },
            submit:        { zh: '发表评论', en: 'Post Comment' },
            justNow:       { zh: '刚刚', en: 'just now' },
            minAgo:        { zh: '分钟前', en: 'min ago' },
            hourAgo:       { zh: '小时前', en: 'h ago' },
            dayAgo:        { zh: '天前', en: 'd ago' },
            del:           { zh: '删除', en: 'Delete' },
            delConfirm:    { zh: '确定要删除这条评论吗？', en: 'Delete this comment?' }
        },
        about: {
            heroTag:       { zh: '关于我', en: 'About Me' },
            pageTitle:     { zh: '关于鲁三发', en: '关于鲁三发' },
            read:          { zh: '阅读', en: 'Read' },
            intro:         { zh: '开发者 · 技术写作爱好者 · 相信代码之外还有更广阔的风景。',
                             en: 'Developer · Technical writer · Believes there is a wider horizon beyond code.' },
            poemTitle:     { zh: '前赤壁赋', en: 'Red Cliff Rhapsody' },
            poemL1:        { zh: '寄蜉蝣于天地', en: 'Like mayflies we drift between heaven and earth' },
            poemL2:        { zh: '渺沧海之一粟', en: 'A single grain in the vast sea' },
            poemL3:        { zh: '哀吾生之须臾', en: 'I grieve our fleeting span of life' },
            poemL4:        { zh: '羡长江之无穷', en: 'And envy the endless Yangtze' },
            poemL5:        { zh: '挟飞仙以遨游', en: 'To roam hand in hand with the immortals' },
            poemL6:        { zh: '抱明月而长终', en: 'Embracing the moon through eternity' },
            poemL7:        { zh: '逝者如斯，而未尝往也。', en: 'The river flows on, yet never departs.' },
            poemL8:        { zh: '自其变者而观之，', en: 'From the perspective of change,' },
            poemL9:        { zh: '则天地曾不能以一瞬；', en: 'heaven and earth cannot endure a breath;' },
            poemL10:       { zh: '自其不变者而观之，', en: 'From the perspective of constancy,' },
            poemL11:       { zh: '则物与我皆无尽也。', en: 'both things and self are endless.' },
            poemL12:       { zh: '而又何羡乎！', en: '— why then should we envy?' },
            poemL13:       { zh: '且夫天地之间，物各有主，', en: 'Between heaven and earth, each thing has its owner;' },
            poemL14:       { zh: '苟非吾之所有，虽一毫而莫取。', en: 'what is not mine, I shall not take, not a single thread.' },
            poemL15:       { zh: '惟江上之清风，与山间之明月，', en: 'Only the river breeze, and the moon between the hills —' },
            poemL16:       { zh: '耳得之而为声，目遇之而成色，', en: 'the ear receives them as sound, the eye as light,' },
            poemL17:       { zh: '取之无禁，用之不竭，', en: 'take them, no one forbids; use them, they never run dry —' },
            poemL18:       { zh: '是造物者之无尽藏也，而吾与子之所共适。', en: 'this is the Creator\'s endless storehouse, for you and me to share and enjoy.' },
            contact:       { zh: '联系方式', en: 'Contact' },
            skills:        { zh: '技能栈', en: 'Skills' }
        },
        footer: {
            copyright:     { zh: '© 鲁三发', en: '© 鲁三发' }
        },
        common: {
            loading:       { zh: '加载中...', en: 'Loading...' },
            articleSuffix: { zh: ' | 鲁三发', en: ' | 鲁三发' }
        },
        notfound: {
            heroTitle:     { zh: '个人主页', en: '' },
            msg:           { zh: '迷失在漩涡里了。页面未找到。', en: 'Lost in the swirl. Page not found.' },
            backHome:      { zh: '回到首页', en: 'Back Home' }
        }
    };

    var DATE_FMT = {
        zh: function (d) {
            var m = String(d.getMonth() + 1).padStart(2, '0');
            var day = String(d.getDate()).padStart(2, '0');
            return d.getFullYear() + '-' + m + '-' + day;
        },
        en: function (d) {
            var m = String(d.getMonth() + 1).padStart(2, '0');
            var day = String(d.getDate()).padStart(2, '0');
            return m + '/' + day + '/' + d.getFullYear();
        }
    };

    function detectLang() {
        var hash = (window.location.hash || '').toLowerCase().replace('#', '');
        if (hash === 'zh' || hash === 'en') return hash;
        var stored = localStorage.getItem('lang');
        if (stored === 'zh' || stored === 'en') return stored;
        if (navigator.language && navigator.language.toLowerCase().indexOf('zh') === 0) return 'zh';
        return 'zh';
    }

    var currentLang = detectLang();

    function t(key) {
        var parts = key.split('.');
        var node = DICT;
        for (var i = 0; i < parts.length; i++) {
            if (node == null) return key;
            node = node[parts[i]];
        }
        if (node == null) return key;
        if (typeof node === 'string') return node;
        return node[currentLang] || node.zh || key;
    }

    function applyToDOM(root) {
        root = root || document;
        var nodes = root.querySelectorAll('[data-i18n]');
        for (var i = 0; i < nodes.length; i++) {
            var el = nodes[i];
            var key = el.getAttribute('data-i18n');
            el.textContent = t(key);
        }
        var phNodes = root.querySelectorAll('[data-i18n-placeholder]');
        for (var j = 0; j < phNodes.length; j++) {
            var pel = phNodes[j];
            var pkey = pel.getAttribute('data-i18n-placeholder');
            pel.setAttribute('placeholder', t(pkey));
        }
        document.documentElement.lang = currentLang === 'zh' ? 'zh-CN' : 'en';
    }

    function setLang(lang) {
        if (lang !== 'zh' && lang !== 'en') return;
        currentLang = lang;
        localStorage.setItem('lang', lang);
        var clean = window.location.pathname + window.location.search;
        window.history.replaceState(null, '', clean + '#' + lang);
        applyToDOM();
        if (typeof window.__onLangChange === 'function') {
            window.__onLangChange(lang);
        }
    }

    function getLang() { return currentLang; }

    function formatDate(dateStr) {
        var d = new Date(dateStr);
        if (isNaN(d.getTime())) return dateStr;
        return (DATE_FMT[currentLang] || DATE_FMT.zh)(d);
    }

    global.__I18N__ = {
        t: t,
        formatDate: formatDate,
        setLang: setLang,
        getLang: getLang,
        applyToDOM: applyToDOM
    };

    global.t = t;
})(typeof window !== 'undefined' ? window : this);