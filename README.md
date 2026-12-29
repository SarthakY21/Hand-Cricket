# 🏏 Hand Cricket

Classic childhood **Hand Cricket** as a real-time multiplayer web game — zero external dependencies!

## Features
- **Classic rules:** 1–5 fingers = 1–5 runs, **👍 Thumb = 6 runs**, **same number = OUT!**
- **Anti-cheat hidden picks:** Throws stay hidden on the server until both players lock in.
- **Juicy animations:** 3–2–1 fist-pump reveal countdown, exploding SVG stumps on OUT, arcing ball on SIX, boundary streak on FOUR, spinning 3D toss coin, floating score flyers, confetti, and Web Audio sound effects.
- **Responsive layout:**
  - **Laptop / Desktop:** Hands face each other on the **left and right**.
  - **Mobile:** Opponent's hand sits at the **top** and your hand sits at the **bottom**.
- **Modes:** Create Room (4-letter code + shareable `?room=CODE` link), Join Room, Quick Match, and solo **Play vs Bot**.

## Run Locally
```bash
node server.js
```
Open `http://localhost:3000`.

## Host Online Free (Play Even When Your Laptop Is Off)

### Option 1: Render.com (Recommended — Free Tier)
1. Push this folder to a new **GitHub** repository.
2. Go to [render.com](https://render.com) → sign in with GitHub → **New +** → **Web Service** (or **Blueprint**, since `render.yaml` is already included!).
3. Select your repository and click **Deploy Web Service**.
   - **Runtime:** Node
   - **Build Command:** *(leave empty)*
   - **Start Command:** `node server.js`
   - **Plan:** Free
4. Wait ~1 minute. Render gives you a permanent `https://your-app.onrender.com` link with automatic `wss://` WebSocket support!

> **Note:** On Render's free tier, the server sleeps after ~15 minutes of inactivity and wakes up automatically (~30–50s) when someone opens the link.

### Option 2: Railway / Fly.io
Both detect `package.json` (`npm start` → `node server.js`) and respect `process.env.PORT` automatically.
