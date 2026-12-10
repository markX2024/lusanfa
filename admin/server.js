const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const POSTS_DIR = path.join(PUBLIC_DIR, 'posts');
const INDEX_FILE = path.join(POSTS_DIR, 'index.json');
const CATS_FILE = path.join(POSTS_DIR, 'categories.json');

if (!fs.existsSync(POSTS_DIR)) fs.mkdirSync(POSTS_DIR, { recursive: true });
if (!fs.existsSync(INDEX_FILE)) fs.writeFileSync(INDEX_FILE, '[]', 'utf8');
if (!fs.existsSync(CATS_FILE)) fs.writeFileSync(CATS_FILE, JSON.stringify(['数学', '大模型', 'Agent', '架构']), 'utf8');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));


function readCategories() {
    try { return JSON.parse(fs.readFileSync(CATS_FILE, 'utf8')); }
    catch (e) { return ['架构']; }
}

function writeCategories(cats) {
    fs.writeFileSync(CATS_FILE, JSON.stringify(cats), 'utf8');
}
app.use('/admin/static', express.static(path.join(__dirname)));

function readIndex() {
    try {
        return JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    } catch (e) {
        return [];
    }
}

function writeIndex(index) {
    fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2), 'utf8');
}

function generateSlug(title) {
    const base = title.toLowerCase()
        .replace(/[^\w\s\u4e00-\u9fa5-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    const rand = crypto.randomBytes(2).toString('hex');
    return (base || 'post') + '-' + rand;
}

function readPostFile(filename) {
    const filepath = path.join(POSTS_DIR, filename);
    if (!fs.existsSync(filepath)) return null;
    const raw = fs.readFileSync(filepath, 'utf8');
    if (filename.endsWith('.md')) {
        return { content: raw };
    }
    try {
        return JSON.parse(raw);
    } catch (e) {
        return null;
    }
}

function writePostFile(filename, data) {
    fs.writeFileSync(path.join(POSTS_DIR, filename), JSON.stringify(data, null, 2), 'utf8');
}

function deletePostFile(filename) {
    const filepath = path.join(POSTS_DIR, filename);
    if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
}

function getPostContent(meta) {
    const filepath = path.join(POSTS_DIR, meta.filename);
    if (!fs.existsSync(filepath)) return null;
    const raw = fs.readFileSync(filepath, 'utf8');
    if (meta.filename.endsWith('.md')) return raw;
    try {
        const obj = JSON.parse(raw);
        return obj.content || null;
    } catch (e) {
        return null;
    }
}

app.get('/', (req, res) => {
    res.sendFile(path.join(ROOT, 'index.html'));
});

app.get('/blog', (req, res) => {
    res.sendFile(path.join(ROOT, 'blog.html'));
});

app.get('/about', (req, res) => {
    res.sendFile(path.join(ROOT, 'about.html'));
});

app.get('/blog-detail', (req, res) => {
    res.sendFile(path.join(ROOT, 'blog-detail.html'));
});

app.get('/admin/dashboard.html', (req, res) => {
    res.sendFile(path.join(__dirname, 'dashboard.html'));
});

app.use(express.static(ROOT));
app.use('/public', express.static(PUBLIC_DIR));


app.get('/api/categories', (req, res) => {
    res.json(readCategories());
});

app.post('/api/categories', (req, res) => {
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'name required' });
    const cats = readCategories();
    const trimmed = name.trim();
    if (cats.indexOf(trimmed) >= 0) return res.json({ success: true, categories: cats });
    cats.push(trimmed);
    writeCategories(cats);
    res.json({ success: true, categories: cats });
});

app.put('/api/categories/:oldName', (req, res) => {
    const { name } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'name required' });
    const cats = readCategories();
    const oldName = decodeURIComponent(req.params.oldName);
    const idx = cats.indexOf(oldName);
    if (idx === -1) return res.status(404).json({ error: 'not found' });
    cats[idx] = name.trim();
    writeCategories(cats);
    const index = readIndex();
    index.forEach(p => { if (p.category === oldName) p.category = name.trim(); });
    writeIndex(index);
    res.json({ success: true, categories: cats });
});

app.delete('/api/categories/:name', (req, res) => {
    const cats = readCategories();
    const name = decodeURIComponent(req.params.name);
    const idx = cats.indexOf(name);
    if (idx === -1) return res.status(404).json({ error: 'not found' });
    cats.splice(idx, 1);
    writeCategories(cats);
    const index = readIndex();
    index.forEach(p => { if (p.category === name) p.category = null; });
    writeIndex(index);
    res.json({ success: true, categories: cats });
});

app.get('/api/posts', (req, res) => {
    const index = readIndex();
    const sorted = index.sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json(sorted);
});

app.get('/api/posts/:slug', (req, res) => {
    const index = readIndex();
    const meta = index.find(p => p.slug === req.params.slug);
    if (!meta) return res.status(404).json({ error: 'Post not found' });
    const content = getPostContent(meta);
    if (content === null) return res.status(404).json({ error: 'Post file not found' });
    res.json({
        slug: meta.slug,
        title: meta.title,
        excerpt: meta.excerpt,
        tags: meta.tags,
        date: meta.date,
        category: meta.category || null,
        content
    });
});

app.post('/api/posts', (req, res) => {
    const { title, excerpt, content, tags, slug, date, category } = req.body;
    if (!title || !content) {
        return res.status(400).json({ error: 'title and content are required' });
    }

    let finalSlug = slug || generateSlug(title);
    const index = readIndex();
    const exists = index.find(p => p.slug === finalSlug);
    if (exists) {
        finalSlug = finalSlug + '-' + crypto.randomBytes(3).toString('hex');
    }

    const finalDate = date || new Date().toISOString().slice(0, 10);
    const finalTags = Array.isArray(tags) ? tags : (tags ? String(tags).split(',').map(t => t.trim()).filter(Boolean) : []);

    const filename = finalSlug + '.md';
    const filePath = path.join(POSTS_DIR, filename);
    fs.writeFileSync(filePath, content, 'utf8');

    index.push({
        slug: finalSlug,
        title,
        excerpt: excerpt || content.slice(0, 100),
        tags: finalTags,
        category: category || '架构',
        date: finalDate,
        filename
    });
    writeIndex(index);

    res.json({ success: true, slug: finalSlug });
});

app.put('/api/posts/:slug', (req, res) => {
    const index = readIndex();
    const idx = index.findIndex(p => p.slug === req.params.slug);
    if (idx === -1) return res.status(404).json({ error: 'Post not found' });

    const meta = index[idx];
    const isMd = meta.filename.endsWith('.md');
    const contentPath = path.join(POSTS_DIR, meta.filename);

    const { title, excerpt, content, tags, category } = req.body;
    const finalTags = Array.isArray(tags) ? tags : (tags ? String(tags).split(',').map(t => t.trim()).filter(Boolean) : []);

    if (content !== undefined && content !== null) {
        if (isMd) {
            fs.writeFileSync(contentPath, content, 'utf8');
        } else {
            const post = readPostFile(meta.filename);
            const updated = Object.assign({}, post, {
                title: title || post.title,
                excerpt: excerpt !== undefined ? excerpt : post.excerpt,
                content,
                tags: finalTags
            });
            writePostFile(meta.filename, updated);
        }
    }

    index[idx] = {
        slug: meta.slug,
        title: title || meta.title,
        excerpt: excerpt !== undefined ? excerpt : meta.excerpt,
        tags: finalTags,
        category: category !== undefined ? category : meta.category,
        date: meta.date,
        filename: meta.filename
    };
    writeIndex(index);

    res.json({ success: true, slug: meta.slug });
});

app.delete('/api/posts/:slug', (req, res) => {
    const index = readIndex();
    const idx = index.findIndex(p => p.slug === req.params.slug);
    if (idx === -1) return res.status(404).json({ error: 'Post not found' });

    const meta = index[idx];
    deletePostFile(meta.filename);
    index.splice(idx, 1);
    writeIndex(index);

    res.json({ success: true });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
    console.log('========================================');
    console.log('  鲁三发 站点管理后台已启动');
    console.log('----------------------------------------');
    console.log('  Admin Panel:  http://localhost:' + PORT + '/admin/dashboard.html');
    console.log('  Live Site:    http://localhost:' + PORT + '/public/index.html');
    console.log('  Blog:         http://localhost:' + PORT + '/public/blog.html');
    console.log('========================================');
});