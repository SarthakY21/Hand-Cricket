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



> **Note:** On Render's free tier, the server sleeps after ~15 minutes of inactivity and wakes up automatically (~30–50s) when someone opens the link.

### Option 2: Railway / Fly.io
Both detect `package.json` (`npm start` → `node server.js`) and respect `process.env.PORT` automatically.
