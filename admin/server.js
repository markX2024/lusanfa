const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const POSTS_DIR = path.join(PUBLIC_DIR, 'posts');
const INDEX_FILE = path.join(POSTS_DIR, 'index.json');

if (!fs.existsSync(POSTS_DIR)) fs.mkdirSync(POSTS_DIR, { recursive: true });
if (!fs.existsSync(INDEX_FILE)) fs.writeFileSync(INDEX_FILE, '[]', 'utf8');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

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
    try {
        return JSON.parse(fs.readFileSync(filepath, 'utf8'));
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

app.get('/api/posts', (req, res) => {
    const index = readIndex();
    const sorted = index.sort((a, b) => new Date(b.date) - new Date(a.date));
    res.json(sorted);
});

app.get('/api/posts/:slug', (req, res) => {
    const index = readIndex();
    const meta = index.find(p => p.slug === req.params.slug);
    if (!meta) return res.status(404).json({ error: 'Post not found' });
    const post = readPostFile(meta.filename);
    if (!post) return res.status(404).json({ error: 'Post file not found' });
    res.json(post);
});

app.post('/api/posts', (req, res) => {
    const { title, excerpt, content, tags, slug, date } = req.body;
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
    const postData = {
        slug: finalSlug,
        title,
        excerpt: excerpt || content.slice(0, 100),
        tags: Array.isArray(tags) ? tags : (tags ? String(tags).split(',').map(t => t.trim()).filter(Boolean) : []),
        date: finalDate,
        content
    };

    const filename = finalSlug + '.json';
    writePostFile(filename, postData);

    index.push({
        slug: finalSlug,
        title,
        excerpt: excerpt || content.slice(0, 100),
        tags: postData.tags,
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
    const post = readPostFile(meta.filename);
    if (!post) return res.status(404).json({ error: 'Post file not found' });

    const { title, excerpt, content, tags } = req.body;
    const finalTags = Array.isArray(tags) ? tags : (tags ? String(tags).split(',').map(t => t.trim()).filter(Boolean) : []);

    const updated = Object.assign({}, post, {
        title: title || post.title,
        excerpt: excerpt !== undefined ? excerpt : post.excerpt,
        content: content || post.content,
        tags: finalTags
    });

    writePostFile(meta.filename, updated);

    index[idx] = {
        slug: meta.slug,
        title: updated.title,
        excerpt: updated.excerpt,
        tags: finalTags,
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