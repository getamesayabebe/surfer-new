const express = require('express');
const nodemailer = require('nodemailer');
const cors = require('cors');
const path = require('path');
const session = require('express-session');

const app = express();
const PORT = 3000;
const activeSessionsByEmail = new Map();

// Simple in-memory user store (in production, use a database)
const users = [
    {
        email: 'admin@surfer.com',
        password: 'admin123',
        name: 'Admin',
        photo: '',
        role: 'admin',
        banned: false
    }
];

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname)));

// Session middleware
app.use(session({
    secret: 'your-secret-key', // Change this to a secure secret
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false } // Set to true if using HTTPS
}));

function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

function getCurrentUser(req) {
    if (!req.session.userId) return null;
    return users.find(u => u.email === req.session.userId) || null;
}

function isAdmin(user) {
    return getUserRole(user) === 'admin';
}

function getUserRole(user) {
    if (!user) return 'user';
    if (user.email === 'admin@surfer.com') return 'admin';
    return user.role || 'user';
}

function isBanned(user) {
    return Boolean(user && user.banned);
}

function markSignedIn(email) {
    const key = normalizeEmail(email);
    const current = activeSessionsByEmail.get(key) || 0;
    activeSessionsByEmail.set(key, current + 1);
}

function markSignedOut(email) {
    const key = normalizeEmail(email);
    const current = activeSessionsByEmail.get(key) || 0;
    if (current <= 1) {
        activeSessionsByEmail.delete(key);
    } else {
        activeSessionsByEmail.set(key, current - 1);
    }
}

function isCurrentlySignedIn(email) {
    const key = normalizeEmail(email);
    return (activeSessionsByEmail.get(key) || 0) > 0;
}

function clearUserSessions(email) {
    activeSessionsByEmail.delete(normalizeEmail(email));
}

// Sign up endpoint
app.post('/api/signup', (req, res) => {
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password || '');

    if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
    }

    if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const existingUser = users.find(u => u.email === email);
    if (existingUser) {
        return res.status(409).json({ error: 'Email already registered' });
    }

    users.push({
        email,
        password,
        name: email.split('@')[0],
        photo: '',
        role: email === 'admin@surfer.com' ? 'admin' : 'user',
        banned: false
    });
    req.session.userId = email;
    markSignedIn(email);
    res.status(201).json({ message: 'Account created and signed in' });
});

// Sign in endpoint
app.post('/api/signin', (req, res) => {
    const email = normalizeEmail(req.body.email);
    const password = String(req.body.password || '');

    if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
    }

    let user = users.find(u => u.email === email);
    if (!user && email === 'admin@surfer.com') {
        // Keep admin account available after restarts for this demo app.
        user = { email, password, name: 'Admin', photo: '', role: 'admin' };
        users.push(user);
    }
    if (!user) {
        return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (isBanned(user)) {
        return res.status(403).json({ error: 'This account is banned' });
    }

    // Check password (demo only)
    if (password !== user.password) {
        return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Set session
    req.session.userId = user.email;
    markSignedIn(user.email);
    res.json({ message: 'Sign in successful' });
});

// Sign out endpoint
app.post('/api/signout', (req, res) => {
    const userEmail = req.session.userId;
    req.session.destroy(err => {
        if (err) {
            return res.status(500).json({ error: 'Could not sign out' });
        }
        if (userEmail) {
            markSignedOut(userEmail);
        }
        res.json({ message: 'Sign out successful' });
    });
});

// Check if signed in
app.get('/api/auth-status', (req, res) => {
    const user = getCurrentUser(req);
    if (user) {
        if (isBanned(user)) {
            const userEmail = user.email;
            req.session.destroy(() => {
                markSignedOut(userEmail);
                res.json({ signedIn: false, banned: true });
            });
            return;
        }
        res.json({
            signedIn: true,
            user: user.email,
            name: user.name || user.email,
            photo: user.photo || '',
            role: getUserRole(user),
            banned: isBanned(user)
        });
    } else {
        res.json({ signedIn: false });
    }
});

app.get('/api/profile', (req, res) => {
    const user = getCurrentUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Not signed in' });
    }
    if (isBanned(user)) {
        return res.status(403).json({ error: 'This account is banned' });
    }

    res.json({
        email: user.email,
        name: user.name || '',
        photo: user.photo || '',
        role: getUserRole(user),
        banned: isBanned(user)
    });
});

app.put('/api/profile', (req, res) => {
    const user = getCurrentUser(req);
    if (!user) {
        return res.status(401).json({ error: 'Not signed in' });
    }
    if (isBanned(user)) {
        return res.status(403).json({ error: 'This account is banned' });
    }

    const name = String(req.body.name || '').trim();
    const photo = String(req.body.photo || '').trim();

    if (!name) {
        return res.status(400).json({ error: 'Name is required' });
    }

    user.name = name;
    user.photo = photo;

    res.json({
        message: 'Profile updated',
        profile: {
            email: user.email,
            name: user.name,
            photo: user.photo,
            role: getUserRole(user),
            banned: isBanned(user)
        }
    });
});

app.get('/api/admin/users', (req, res) => {
    const currentUser = getCurrentUser(req);
    if (!isAdmin(currentUser)) {
        return res.status(403).json({ error: 'Admin access required' });
    }

    const safeUsers = users.map(u => ({
        email: u.email,
        name: u.name || '',
        photo: u.photo || '',
        role: getUserRole(u),
        banned: isBanned(u),
        signedIn: isCurrentlySignedIn(u.email)
    }));
    res.json({ users: safeUsers });
});

app.put('/api/admin/users/:email', (req, res) => {
    const currentUser = getCurrentUser(req);
    if (!isAdmin(currentUser)) {
        return res.status(403).json({ error: 'Admin access required' });
    }

    const targetEmail = normalizeEmail(req.params.email);
    const targetUser = users.find(u => u.email === targetEmail);
    if (!targetUser) {
        return res.status(404).json({ error: 'User not found' });
    }

    const name = String(req.body.name || '').trim();
    const photo = String(req.body.photo || '').trim();
    if (!name) {
        return res.status(400).json({ error: 'Name is required' });
    }

    targetUser.name = name;
    targetUser.photo = photo;

    res.json({ message: 'User updated' });
});

app.delete('/api/admin/users/:email', (req, res) => {
    const currentUser = getCurrentUser(req);
    if (!isAdmin(currentUser)) {
        return res.status(403).json({ error: 'Admin access required' });
    }

    const targetEmail = normalizeEmail(req.params.email);
    const targetIndex = users.findIndex(u => u.email === targetEmail);
    if (targetIndex === -1) {
        return res.status(404).json({ error: 'User not found' });
    }

    if (users[targetIndex].role === 'admin') {
        return res.status(400).json({ error: 'Cannot delete admin account' });
    }

    users.splice(targetIndex, 1);
    clearUserSessions(targetEmail);
    res.json({ message: 'User deleted' });
});

app.patch('/api/admin/users/:email/ban', (req, res) => {
    const currentUser = getCurrentUser(req);
    if (!isAdmin(currentUser)) {
        return res.status(403).json({ error: 'Admin access required' });
    }

    const targetEmail = normalizeEmail(req.params.email);
    const targetUser = users.find(u => u.email === targetEmail);
    if (!targetUser) {
        return res.status(404).json({ error: 'User not found' });
    }

    if (getUserRole(targetUser) === 'admin') {
        return res.status(400).json({ error: 'Cannot ban admin account' });
    }

    const banned = Boolean(req.body.banned);
    targetUser.banned = banned;
    if (banned) {
        clearUserSessions(targetEmail);
    }

    res.json({ message: banned ? 'User banned' : 'User unbanned' });
});

// Endpoint to handle contact form submission
app.post('/api/contact', async (req, res) => {
    const { name, email, message } = req.body;

    if (!name || !email || !message) {
        return res.status(400).json({ error: 'All fields are required' });
    }

    // Configure your email transporter
    // For Gmail, use an App Password (see: https://support.google.com/accounts/answer/185833)
    const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: 'getadagim5@gmail.com', // Recipient and Sender
            pass: 'xcxd gogf gvab rbnq' // Replace with your actual Gmail App Password
        }
    });

    const mailOptions = {
        from: 'getadagim5@gmail.com',
        to: 'getadagim5@gmail.com',
        subject: `New Contact Message from ${name}`,
        text: `
Name: ${name}
Email: ${email}
Message: ${message}
        `
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log(`Email sent from ${email} via /api/contact`);
        res.status(200).json({ message: 'Message sent successfully!' });
    } catch (error) {
        console.error('Error sending email:', error);
        res.status(500).json({ error: 'Failed to send message. Please check your App Password.' });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
    console.log(`Make sure to set your Gmail App Password in server.js`);
});
