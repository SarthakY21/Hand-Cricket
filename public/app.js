(() => {
  const $ = (id) => document.getElementById(id);

  // ---------------- State ----------------
  let ws = null;
  let wsId = null;          // Server-assigned socket ID (kept separate from bot mode)
  let myId = null;          // Active match player ID (wsId online, 'you' in bot mode)
  let mode = 'online';      // 'online' | 'bot'
  let state = null;
  let inQueue = false;
  let pendingMatchAction = false;
  let lastRevealSeq = -1;
  let lastRenderedResultKey = '';
  let lastAnimatedTossKey = '';
  let lastRenderedRuns = 0;
  let lastRenderedWickets = 0;
  let botTimer = null;
  let isAnimatingReveal = false;
  let revealTimers = [];
  let uiTimers = [];
  let lastFocusedBeforeModal = null;

  // Timer helpers so leaving screens never leaks stray FX/SFX
  function trackUiTimer(fn, ms) {
    const t = setTimeout(() => {
      uiTimers = uiTimers.filter((x) => x !== t);
      fn();
    }, ms);
    uiTimers.push(t);
    return t;
  }

  function clearUiTimers() {
    for (const t of uiTimers) clearTimeout(t);
    uiTimers = [];
  }

  function clearRevealTimers() {
    for (const t of revealTimers) clearTimeout(t);
    revealTimers = [];
    isAnimatingReveal = false;
  }

  function clearAllTimers() {
    clearTimeout(botTimer);
    botTimer = null;
    clearRevealTimers();
    clearUiTimers();
  }

  // Ambient stadium floodlight sparkles
  (function initParticles() {
    const wrap = $('stadium-particles');
    if (!wrap) return;
    for (let i = 0; i < 18; i++) {
      const dot = document.createElement('span');
      dot.className = 'sparkle-dot';
      dot.style.left = `${Math.random() * 100}%`;
      dot.style.setProperty('--dur', `${10 + Math.random() * 10}s`);
      dot.style.setProperty('--delay', `-${Math.random() * 14}s`);
      wrap.appendChild(dot);
    }
  })();

  function triggerAnim(el, cls, durationMs = 700) {
    if (!el) return;
    el.classList.remove(cls);
    requestAnimationFrame(() => {
      el.classList.add(cls);
      trackUiTimer(() => el.classList.remove(cls), durationMs);
    });
  }

  function spawnCallout(text, kind) {
    const fx = $('fx-layer');
    if (!fx) return;
    const el = document.createElement('div');
    el.className = `big-callout ${kind}`;
    el.textContent = text;
    fx.appendChild(el);
    trackUiTimer(() => el.remove(), 1000);
  }

  function spawnScoreFlyer(runs, anchorEl) {
    const fx = $('fx-layer');
    if (!fx || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = `score-flyer${runs === 6 ? ' six' : runs === 4 ? ' four' : ''}`;
    el.textContent = `+${runs}`;
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top + rect.height / 2}px`;
    fx.appendChild(el);
    trackUiTimer(() => el.remove(), 1000);
  }

  function restartClass(el, baseClass, activeClass, hideAfterMs = 0) {
    if (!el) return;
    el.className = baseClass;
    requestAnimationFrame(() => {
      el.classList.add(activeClass);
      if (hideAfterMs > 0) {
        trackUiTimer(() => {
          el.classList.remove(activeClass);
          el.classList.add('hidden');
        }, hideAfterMs);
      }
    });
  }

  function playOutcomeFX(rev, youHandEl, oppHandEl) {
    const arenaEl = $('game-arena');
    const flashEl = $('arena-flash');
    const waveEl = $('arena-shockwave');
    const ballEl = $('flying-ball');
    const stumpsEl = $('stumps-burst');

    if (rev.outcome === 'out') {
      SFX.out();
      triggerAnim(arenaEl, 'shake-heavy', 600);
      restartClass(flashEl, 'arena-flash', 'out');
      restartClass(waveEl, 'shockwave out', 'active');
      if (stumpsEl) {
        stumpsEl.className = 'stumps-burst';
        requestAnimationFrame(() => {
          stumpsEl.classList.add('active');
          trackUiTimer(() => {
            stumpsEl.classList.remove('active');
            stumpsEl.classList.add('hidden');
          }, 780);
        });
      }
      spawnCallout('OUT! ☝️', 'out');
    } else if (rev.runs === 6) {
      SFX.six();
      fireConfetti(80, ['#fbbf24', '#fde047', '#ffffff', '#34d399']);
      triggerAnim(arenaEl, 'shake', 460);
      restartClass(flashEl, 'arena-flash', 'six');
      restartClass(waveEl, 'shockwave six', 'active');
      if (ballEl) {
        ballEl.textContent = '🔴';
        ballEl.className = 'flying-ball';
        requestAnimationFrame(() => {
          ballEl.classList.add('six-arc');
          trackUiTimer(() => {
            ballEl.classList.remove('six-arc');
            ballEl.classList.add('hidden');
          }, 900);
        });
      }
      spawnCallout('SIXER! +6', 'six');
      spawnScoreFlyer(6, rev.batterId === myId ? youHandEl : oppHandEl);
    } else if (rev.runs === 4) {
      SFX.four();
      fireConfetti(40, ['#34d399', '#6ee7b7', '#ffffff']);
      restartClass(flashEl, 'arena-flash', 'four');
      restartClass(waveEl, 'shockwave run', 'active');
      if (ballEl) {
        ballEl.textContent = '🔴';
        ballEl.className = 'flying-ball';
        requestAnimationFrame(() => {
          ballEl.classList.add('four-streak');
          trackUiTimer(() => {
            ballEl.classList.remove('four-streak');
            ballEl.classList.add('hidden');
          }, 700);
        });
      }
      spawnCallout('FOUR! +4', 'four');
      spawnScoreFlyer(4, rev.batterId === myId ? youHandEl : oppHandEl);
    } else {
      SFX.run(rev.runs);
      restartClass(flashEl, 'arena-flash', 'run');
      restartClass(waveEl, 'shockwave run', 'active');
      spawnScoreFlyer(rev.runs, rev.batterId === myId ? youHandEl : oppHandEl);
    }
  }

  function playBallSfx(rev) {
    if (!rev) return;
    if (rev.outcome === 'out') SFX.out();
    else if (rev.runs === 6) SFX.six();
    else if (rev.runs === 4) SFX.four();
    else SFX.run(rev.runs);
  }

  // Confetti particle system (DPR-aware & delta-time normalized for 60/120/144Hz)
  const confettiCanvas = $('confetti-canvas');
  const cCtx = confettiCanvas.getContext('2d');
  let particles = [];
  let confettiRunning = false;
  let lastConfettiTime = 0;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    confettiCanvas.width = Math.floor(window.innerWidth * dpr);
    confettiCanvas.height = Math.floor(window.innerHeight * dpr);
    confettiCanvas.style.width = `${window.innerWidth}px`;
    confettiCanvas.style.height = `${window.innerHeight}px`;
    cCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  function fireConfetti(count = 75, colors = ['#34d399', '#fbbf24', '#ffffff', '#60a5fa', '#fb7185']) {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    for (let i = 0; i < count; i++) {
      particles.push({
        x: window.innerWidth * (0.2 + Math.random() * 0.6),
        y: window.innerHeight * 0.35,
        vx: (Math.random() - 0.5) * 14,
        vy: -Math.random() * 14 - 4,
        size: 6 + Math.random() * 6,
        color: colors[Math.floor(Math.random() * colors.length)],
        rot: Math.random() * 360,
        vrot: (Math.random() - 0.5) * 14,
        life: 95 + Math.random() * 45,
      });
    }
    if (!confettiRunning) {
      confettiRunning = true;
      lastConfettiTime = performance.now();
      requestAnimationFrame(stepConfetti);
    }
  }

  function stepConfetti(now) {
    const dt = Math.min(2.5, Math.max(0.25, (now - lastConfettiTime) / 16.667));
    lastConfettiTime = now;
    cCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    particles = particles.filter((p) => p.life > 0);
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 0.34 * dt;
      p.rot += p.vrot * dt;
      p.life -= dt;
      cCtx.save();
      cCtx.translate(p.x, p.y);
      cCtx.rotate((p.rot * Math.PI) / 180);
      cCtx.globalAlpha = Math.max(0, Math.min(1, p.life / 40));
      cCtx.fillStyle = p.color;
      cCtx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
      cCtx.restore();
    }
    if (particles.length > 0) {
      requestAnimationFrame(stepConfetti);
    } else {
      confettiRunning = false;
    }
  }

  // ---------------- UI Helpers ----------------
  let toastTimer = null;
  function showToast(msg, isError = false) {
    const t = $('toast');
    t.textContent = msg;
    t.className = `toast show${isError ? ' error' : ''}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = 'toast'), 2800);
  }

  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    $(`screen-${name}`).classList.add('active');
  }

  // Safe DOM construction (no innerHTML injection risk)
  function spawnReaction(emoji, name = '') {
    const wrap = $('floating-reactions');
    const el = document.createElement('div');
    el.className = 'floating-emoji';
    el.style.left = `${15 + Math.random() * 70}%`;
    el.appendChild(document.createTextNode(String(emoji)));
    if (name) {
      const span = document.createElement('span');
      span.textContent = String(name);
      el.appendChild(span);
    }
    wrap.appendChild(el);
    trackUiTimer(() => el.remove(), 2200);
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function formatOvers(balls) {
    return `${Math.floor(balls / 6)}.${balls % 6}`;
  }

  function getSettings() {
    return {
      maxWickets: Number($('setting-wickets').value) || 1,
      maxBalls: Number($('setting-balls').value) || 0,
    };
  }

  function getPlayerName() {
    const v = $('player-name').value.trim();
    if (v) {
      try { localStorage.setItem('hc_name', v); } catch { /* ignore */ }
    }
    return v || 'Player';
  }

  function settingsLabel(s) {
    const w = `${s.maxWickets} Wicket${s.maxWickets > 1 ? 's' : ''}`;
    const b = s.maxBalls === 0 ? 'Unlimited balls' : `${s.maxBalls} balls (${s.maxBalls / 6} ov)`;
    return `${w} • ${b}`;
  }

  function setMatchActionsBusy(busy) {
    pendingMatchAction = busy;
    $('btn-create').disabled = busy;
    $('btn-quick').disabled = busy;
    $('btn-join').disabled = busy;
  }

  function resetMatchVisualTrackers() {
    lastAnimatedTossKey = '';
    lastRenderedRuns = 0;
    lastRenderedWickets = 0;
    lastRenderedResultKey = '';
    const coin = $('toss-coin');
    if (coin) coin.className = 'coin';
    const stumps = $('stumps-burst');
    if (stumps) stumps.className = 'stumps-burst hidden';
    const ball = $('flying-ball');
    if (ball) ball.className = 'flying-ball hidden';
  }

  // Create picker buttons ONCE and update selected/disabled in place (preserves focus!)
  const pickerHandlers = {};
  function syncHandButtons(containerId, onPick, selectedVal = null, disabled = false) {
    const container = $(containerId);
    pickerHandlers[containerId] = onPick;
    const labels = {
      1: '1 Finger',
      2: '2 Fingers',
      3: '3 Fingers',
      4: '4 Fingers',
      5: '5 Fingers',
      6: 'Thumb = 6!',
    };
    if (container.children.length !== 6) {
      container.innerHTML = '';
      for (let n = 1; n <= 6; n++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.val = String(n);
        btn.className = `hand-btn${n === 6 ? ' six-btn' : ''}`;
        btn.setAttribute('aria-label', `${n} - ${labels[n]}`);
        btn.innerHTML = `
          <div class="mini-svg">${HAND_SVG.get(n)}</div>
          <span class="num">${n}</span>
          <span class="tag">${labels[n]}</span>
        `;
        btn.addEventListener('click', () => {
          const handler = pickerHandlers[containerId];
          if (handler && !btn.disabled) handler(n);
        });
        container.appendChild(btn);
      }
    }
    Array.from(container.children).forEach((btn) => {
      const n = Number(btn.dataset.val);
      btn.disabled = disabled;
      btn.classList.toggle('selected', selectedVal === n);
    });
  }

  function copyTextSafe(text, successMsg) {
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        if (ok) showToast(successMsg);
        else showToast('Copy failed — please copy manually.', true);
      } catch {
        showToast('Copy failed — please copy manually.', true);
      }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(fallback);
    } else {
      fallback();
    }
  }

  // ---------------- WebSocket Client ----------------
  const DEFAULT_LIVE_SERVER = 'https://hand-cricket-dv67.onrender.com';

  function getWsUrl() {
    const custom = (window.HAND_CRICKET_SERVER || (() => {
      try { return localStorage.getItem('hc_server_url') || ''; } catch { return ''; }
    })()).trim().replace(/\/$/, '');
    if (custom) {
      return custom.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    }
    const isNative = Boolean(window.Capacitor?.isNativePlatform?.() || location.protocol === 'capacitor:');
    if (isNative) {
      return DEFAULT_LIVE_SERVER.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}`;
  }

  function connectWS() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    const wsUrl = getWsUrl();
    if (!wsUrl) {
      $('conn-badge').textContent = '● Offline (Bot Ready)';
      $('conn-badge').className = 'conn-badge offline';
      return;
    }
    ws = new WebSocket(wsUrl);

    ws.addEventListener('open', () => {
      $('conn-badge').textContent = '● Online';
      $('conn-badge').className = 'conn-badge online';
    });

    ws.addEventListener('close', () => {
      $('conn-badge').textContent = '● Offline';
      $('conn-badge').className = 'conn-badge offline';
      setMatchActionsBusy(false);
      // Cleanly return to home if an online lobby/queue/match was active
      if (mode === 'online' && (state || inQueue)) {
        clearAllTimers();
        state = null;
        inQueue = false;
        resetMatchVisualTrackers();
        showScreen('home');
        showToast('Disconnected from server. Reconnecting...', true);
      }
      setTimeout(connectWS, 2500);
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleServerMessage(msg);
    });
  }

  function sendWS(payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      showToast('Connecting to server... try again in a second.', true);
      return false;
    }
    ws.send(JSON.stringify(payload));
    return true;
  }

  function handleServerMessage(msg) {
    if (msg.type === 'welcome') {
      wsId = msg.id;
      if (mode === 'online') myId = wsId;
      return;
    }
    if (msg.type === 'error') {
      setMatchActionsBusy(false);
      showToast(msg.message || 'Something went wrong', true);
      return;
    }
    if (mode !== 'online') return;

    switch (msg.type) {
      case 'room_created':
        setMatchActionsBusy(false);
        inQueue = false;
        clearAllTimers();
        resetMatchVisualTrackers();
        lastRevealSeq = -1;
        state = msg.state;
        renderState();
        break;
      case 'state':
        setMatchActionsBusy(false);
        inQueue = false;
        state = msg.state;
        renderState();
        break;
      case 'queued':
        setMatchActionsBusy(false);
        inQueue = true;
        clearAllTimers();
        showScreen('lobby');
        $('lobby-title').textContent = 'Finding a Player...';
        $('lobby-subtitle').textContent = 'Quick Match pairs two players who tap Quick Match at the same time. Waiting for another player...';
        $('room-code-box').classList.add('hidden');
        $('btn-lobby-bot').classList.remove('hidden');
        $('lobby-settings-summary').textContent = settingsLabel(msg.settings || getSettings());
        break;
      case 'queue_cancelled':
      case 'left_room':
        setMatchActionsBusy(false);
        inQueue = false;
        clearAllTimers();
        state = null;
        resetMatchVisualTrackers();
        showScreen('home');
        break;
      case 'opponent_left':
        setMatchActionsBusy(false);
        clearAllTimers();
        resetMatchVisualTrackers();
        showToast(msg.message || 'Opponent left the match.', true);
        state = msg.state;
        lastRevealSeq = -1;
        renderState();
        break;
      case 'reaction':
        spawnReaction(msg.emoji, msg.fromId === myId ? 'You' : msg.fromName);
        SFX.click();
        break;
    }
  }

  // ---------------- Local Bot Engine ----------------
  let botPlayerMemory = [];
  let botSelfMemory = [];

  function botChooseNumber(isBatting) {
    if (!isBatting && botPlayerMemory.length >= 2 && Math.random() < 0.3) {
      const last = botPlayerMemory[botPlayerMemory.length - 1];
      return Math.random() < 0.55 ? last : (Math.random() < 0.5 ? 6 : 4);
    }
    if (isBatting && botSelfMemory.length >= 1 && Math.random() < 0.45) {
      const lastSelf = botSelfMemory[botSelfMemory.length - 1];
      const options = [1, 2, 3, 4, 5, 6].filter((n) => n !== lastSelf);
      return options[Math.floor(Math.random() * options.length)];
    }
    const pool = isBatting ? [1, 2, 3, 4, 4, 5, 6, 6] : [1, 2, 3, 4, 5, 6];
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function startBotMatch() {
    clearAllTimers();
    resetMatchVisualTrackers();
    mode = 'bot';
    myId = 'you';
    inQueue = false;
    lastRevealSeq = -1;
    botPlayerMemory = [];
    botSelfMemory = [];
    const settings = getSettings();
    const callerId = Math.random() < 0.5 ? 'you' : 'bot';

    state = {
      code: 'BOT',
      phase: 'toss_call',
      settings,
      you: { id: 'you', name: getPlayerName(), isHost: true },
      opponent: { id: 'bot', name: 'CricBot AI', isHost: false },
      toss: { callerId, call: null, winnerId: null, youPicked: false, youPickValue: null, oppPicked: false, lastResult: null },
      innings: 1,
      batterId: null,
      bowlerId: null,
      target: null,
      currentRuns: 0,
      currentWickets: 0,
      currentBalls: 0,
      youPicked: false,
      youPickValue: null,
      oppPicked: false,
      lastReveal: null,
      firstInningsSummary: null,
      stats: {
        you: { runs: 0, ballsFaced: 0, wicketsLost: 0, fours: 0, sixes: 0, wicketsTaken: 0, history: [] },
        bot: { runs: 0, ballsFaced: 0, wicketsLost: 0, fours: 0, sixes: 0, wicketsTaken: 0, history: [] },
      },
      winnerId: null,
      isTie: false,
      rematchCount: 0,
      youVotedRematch: false,
      _seq: 0,
    };

    renderState();
    if (callerId === 'bot') {
      botTimer = setTimeout(() => {
        if (mode !== 'bot' || !state || state.phase !== 'toss_call') return;
        state.toss.call = Math.random() < 0.5 ? 'odd' : 'even';
        state.phase = 'toss_throw';
        showToast(`CricBot called ${state.toss.call.toUpperCase()}!`);
        renderState();
      }, 900);
    }
  }

  function botHandleTossCall(call) {
    state.toss.call = call;
    state.phase = 'toss_throw';
    renderState();
  }

  function botHandleTossPick(val) {
    const botVal = 1 + Math.floor(Math.random() * 6);
    const sum = val + botVal;
    const parity = sum % 2 === 0 ? 'even' : 'odd';
    const callerWon = parity === state.toss.call;
    const winnerId = callerWon ? state.toss.callerId : (state.toss.callerId === 'you' ? 'bot' : 'you');
    state.toss.youPicked = true;
    state.toss.youPickValue = val;
    state.toss.winnerId = winnerId;
    state.toss.lastResult = {
      picks: { you: val, bot: botVal },
      sum,
      parity,
      call: state.toss.call,
      callerId: state.toss.callerId,
      winnerId,
    };
    state.phase = 'toss_decision';
    renderState();

    if (winnerId === 'bot') {
      botTimer = setTimeout(() => {
        if (mode !== 'bot' || !state || state.phase !== 'toss_decision') return;
        const botChoice = Math.random() < 0.55 ? 'bat' : 'bowl';
        showToast(`CricBot won toss & chose to ${botChoice.toUpperCase()}!`);
        botBeginInnings(1, botChoice === 'bat' ? 'bot' : 'you', botChoice === 'bat' ? 'you' : 'bot');
      }, 1500);
    }
  }

  function botBeginInnings(inningsNumber, batterId, bowlerId) {
    clearTimeout(botTimer);
    clearRevealTimers();
    botPlayerMemory = [];
    botSelfMemory = [];
    lastRenderedRuns = 0;
    lastRenderedWickets = 0;
    state.innings = inningsNumber;
    state.batterId = batterId;
    state.bowlerId = bowlerId;
    state.currentRuns = 0;
    state.currentWickets = 0;
    state.currentBalls = 0;
    state.youPicked = false;
    state.youPickValue = null;
    state.oppPicked = false;
    state.lastReveal = null;
    state.phase = 'playing';
    renderState();
  }

  function botHandleGamePick(playerVal) {
    if (!state || state.phase !== 'playing' || state.youPicked) return;
    const botIsBatting = state.batterId === 'bot';
    const botVal = botChooseNumber(botIsBatting);
    botPlayerMemory.push(playerVal);
    if (botIsBatting) botSelfMemory.push(botVal);

    const batterPick = state.batterId === 'you' ? playerVal : botVal;
    const bowlerPick = state.bowlerId === 'you' ? playerVal : botVal;
    const isOut = batterPick === bowlerPick;

    state.currentBalls += 1;
    const batStats = state.stats[state.batterId];
    const bowlStats = state.stats[state.bowlerId];
    batStats.ballsFaced += 1;

    let outcome = 'run';
    let runsScored = 0;
    if (isOut) {
      outcome = 'out';
      state.currentWickets += 1;
      batStats.wicketsLost += 1;
      bowlStats.wicketsTaken += 1;
    } else {
      runsScored = batterPick;
      state.currentRuns += runsScored;
      batStats.runs += runsScored;
      if (runsScored === 4) batStats.fours += 1;
      if (runsScored === 6) batStats.sixes += 1;
    }
    batStats.history.push({ batterPick, bowlerPick, outcome, runs: runsScored });

    const allOut = state.currentWickets >= state.settings.maxWickets;
    const oversDone = state.settings.maxBalls > 0 && state.currentBalls >= state.settings.maxBalls;
    const targetChased = state.innings === 2 && state.currentRuns >= state.target;

    state.lastReveal = {
      seq: ++state._seq,
      batterId: state.batterId,
      bowlerId: state.bowlerId,
      batterPick,
      bowlerPick,
      outcome,
      runs: runsScored,
      allOut,
      oversDone,
      targetChased,
    };

    state.youPicked = false;
    state.youPickValue = null;
    state.oppPicked = false;

    if (state.innings === 1 && (allOut || oversDone)) {
      state.target = state.currentRuns + 1;
      state.firstInningsSummary = {
        batterId: state.batterId,
        runs: state.currentRuns,
        wickets: state.currentWickets,
        balls: state.currentBalls,
        target: state.target,
        reason: allOut ? 'ALL OUT' : 'BALLS OVER',
      };
      state.phase = 'innings_break';
      renderState();
      botTimer = setTimeout(() => {
        if (mode === 'bot' && state && state.phase === 'innings_break') {
          botBeginInnings(2, state.bowlerId, state.batterId);
        }
      }, 6800);
      return;
    }

    if (state.innings === 2 && (targetChased || allOut || oversDone)) {
      if (targetChased) {
        state.winnerId = state.batterId;
        state.isTie = false;
      } else if (state.currentRuns === state.target - 1) {
        state.winnerId = null;
        state.isTie = true;
      } else {
        state.winnerId = state.bowlerId;
        state.isTie = false;
      }
      state.phase = 'finished';
    }

    renderState();
  }

  // ---------------- Render State ----------------
  function renderState() {
    if (!state) return;
    switch (state.phase) {
      case 'lobby':
        clearRevealTimers();
        showScreen('lobby');
        $('lobby-title').textContent = 'Waiting for Opponent...';
        $('lobby-subtitle').textContent = 'Share this room code with a friend to start the toss!';
        $('room-code-box').classList.remove('hidden');
        $('btn-lobby-bot').classList.add('hidden');
        $('display-room-code').textContent = state.code;
        $('lobby-settings-summary').textContent = settingsLabel(state.settings);
        break;
      case 'toss_call':
      case 'toss_throw':
      case 'toss_decision':
        clearRevealTimers();
        renderToss();
        break;
      case 'playing':
        renderGame();
        break;
      case 'innings_break':
        renderBreakWithFinalReveal();
        break;
      case 'finished':
        renderResultWithFinalReveal();
        break;
    }
  }

  function submitTossPick(n) {
    if (!state || state.phase !== 'toss_throw' || state.toss.youPicked) return;
    if (mode === 'bot') {
      SFX.lock();
      botHandleTossPick(n);
    } else if (sendWS({ type: 'toss_pick', value: n })) {
      SFX.lock();
      state.toss.youPicked = true;
      state.toss.youPickValue = n;
      syncHandButtons('toss-hand-picker', submitTossPick, n, true);
      $('toss-you-status').textContent = 'You: Locked ✓';
      $('toss-you-status').className = 'chip done';
    }
  }

  function renderToss() {
    showScreen('toss');
    const isCaller = state.toss.callerId === myId;
    const oppName = state.opponent?.name || 'Opponent';

    $('toss-call-area').classList.add('hidden');
    $('toss-throw-area').classList.add('hidden');
    $('toss-decision-area').classList.add('hidden');

    if (state.phase === 'toss_call') {
      resetMatchVisualTrackers();
      $('toss-headline').textContent = isCaller ? 'Your Call: Odd or Even?' : `${oppName} is calling the toss...`;
      $('toss-sub').textContent = isCaller
        ? 'Pick Odd or Even, then both throw a hand (1–6).'
        : 'Get ready to throw your hand once they call!';
      if (isCaller) $('toss-call-area').classList.remove('hidden');
      document.querySelectorAll('[data-toss-call]').forEach((b) => (b.disabled = false));
    } else if (state.phase === 'toss_throw') {
      const coin = $('toss-coin');
      if (coin) coin.className = 'coin';
      const callerLabel = isCaller ? 'You' : oppName;
      $('toss-headline').textContent = `${callerLabel} called ${state.toss.call.toUpperCase()}!`;
      $('toss-sub').textContent = 'Both players throw a hand (1–6) simultaneously.';
      $('toss-throw-area').classList.remove('hidden');
      $('toss-you-status').textContent = state.toss.youPicked ? 'You: Locked ✓' : 'You: Choosing...';
      $('toss-you-status').className = `chip${state.toss.youPicked ? ' done' : ''}`;
      $('toss-opp-status').textContent = state.toss.oppPicked ? `${oppName}: Locked ✓` : `${oppName}: Choosing...`;
      $('toss-opp-status').className = `chip${state.toss.oppPicked ? ' done' : ''}`;

      syncHandButtons('toss-hand-picker', submitTossPick, state.toss.youPickValue ?? null, state.toss.youPicked);
    } else if (state.phase === 'toss_decision') {
      const res = state.toss.lastResult;
      const youWon = state.toss.winnerId === myId;
      const youVal = res.picks[myId];
      const oppVal = res.picks[state.opponent.id];

      const tossKey = `${youVal}-${oppVal}-${res.sum}-${res.call}`;
      if (tossKey !== lastAnimatedTossKey) {
        lastAnimatedTossKey = tossKey;
        const coin = $('toss-coin');
        if (coin) {
          coin.className = 'coin';
          requestAnimationFrame(() => {
            coin.classList.add(res.parity === 'even' ? 'flipping-even' : 'flipping-odd');
          });
        }
        SFX.whoosh();
        trackUiTimer(() => {
          if (state && state.phase === 'toss_decision' && youWon) {
            SFX.four();
            fireConfetti(36, ['#fde047', '#34d399', '#ffffff']);
          }
        }, 650);
      }

      $('toss-headline').textContent = youWon ? '🎉 You Won the Toss!' : `${oppName} Won the Toss!`;
      $('toss-sub').textContent = `${youVal} + ${oppVal} = ${res.sum} (${res.parity.toUpperCase()})`;
      $('toss-decision-area').classList.remove('hidden');

      $('toss-rev-you-name').textContent = state.you.name;
      $('toss-rev-you-hand').innerHTML = HAND_SVG.get(youVal);
      $('toss-rev-you-val').textContent = youVal;
      $('toss-rev-opp-name').textContent = oppName;
      $('toss-rev-opp-hand').innerHTML = HAND_SVG.get(oppVal, true);
      $('toss-rev-opp-val').textContent = oppVal;
      $('toss-sum-val').textContent = res.sum;
      $('toss-sum-parity').textContent = res.parity.toUpperCase();

      $('toss-choice-buttons').classList.toggle('hidden', !youWon);
      $('toss-waiting-decision').classList.toggle('hidden', youWon);
      document.querySelectorAll('[data-toss-decision]').forEach((b) => (b.disabled = false));
    }
  }

  function updateScoreboardNumbers(runs, wickets, balls, target, innings, settings, animate) {
    const rEl = $('sb-runs');
    const wEl = $('sb-wickets');
    rEl.textContent = runs;
    wEl.textContent = wickets;
    $('sb-overs').textContent = `${formatOvers(balls)} overs • ${balls} ball${balls === 1 ? '' : 's'}`;
    if (innings === 2 && target !== null) {
      const need = Math.max(0, target - runs);
      const ballsLeftText = settings.maxBalls > 0 ? ` in ${Math.max(0, settings.maxBalls - balls)} balls` : '';
      $('sb-target-info').textContent = `Target: ${target} • Need ${need}${ballsLeftText}`;
      $('sb-target-info').classList.remove('hidden');
    } else {
      $('sb-target-info').classList.add('hidden');
    }
    if (animate) {
      if (runs > lastRenderedRuns) triggerAnim(rEl, 'score-bump', 460);
      if (wickets > lastRenderedWickets) triggerAnim(wEl, 'wicket-bump', 520);
    }
    lastRenderedRuns = runs;
    lastRenderedWickets = wickets;
  }

  function renderBallTicker(batterId, animateLatest = false) {
    const currentBatStats = state?.stats?.[batterId] || { history: [] };
    const ticker = $('ball-ticker');
    ticker.innerHTML = '';
    if (currentBatStats.history.length === 0) {
      ticker.innerHTML = '<span class="muted small">Waiting for first ball...</span>';
    } else {
      const slice = currentBatStats.history.slice(-18);
      slice.forEach((b, idx) => {
        const dot = document.createElement('span');
        const isLast = animateLatest && idx === slice.length - 1;
        if (b.outcome === 'out') {
          dot.className = `ball-dot bout${isLast ? ' pop' : ''}`;
          dot.textContent = 'W';
          dot.title = `OUT! Both showed ${b.batterPick}`;
        } else {
          dot.className = `ball-dot${b.runs === 6 ? ' b6' : b.runs === 4 ? ' b4' : ''}${isLast ? ' pop' : ''}`;
          dot.textContent = b.runs;
          dot.title = `Bat ${b.batterPick} vs Bowl ${b.bowlerPick}`;
        }
        ticker.appendChild(dot);
      });
    }
  }

  function renderRevealCards(rev, youHandEl, oppHandEl, banner, vsCenter, countEl) {
    const yourVal = rev.batterId === myId ? rev.batterPick : rev.bowlerPick;
    const oppVal = rev.batterId === myId ? rev.bowlerPick : rev.batterPick;
    const outcomeClass = rev.outcome === 'out' ? 'revealed-out' : (rev.runs === 6 ? 'revealed-six' : 'revealed-run');

    youHandEl.innerHTML = HAND_SVG.get(yourVal);
    youHandEl.className = `hand-stage ${outcomeClass} slam-in-left`;
    $('arena-you-status').textContent = `Showed ${yourVal}`;
    $('arena-you-status').className = 'pick-indicator';

    oppHandEl.innerHTML = HAND_SVG.get(oppVal, true);
    oppHandEl.className = `hand-stage ${outcomeClass} slam-in-right`;
    $('arena-opp-status').textContent = `Showed ${oppVal}`;
    $('arena-opp-status').className = 'pick-indicator';

    if (countEl) countEl.classList.add('hidden');
    vsCenter.classList.add('hidden');
    banner.classList.remove('hidden');
    if (rev.outcome === 'out') {
      banner.className = 'reveal-banner out';
      $('banner-main').textContent = 'OUT!';
      $('banner-sub').textContent = `MATCHED ${rev.batterPick}`;
    } else if (rev.runs === 6) {
      banner.className = 'reveal-banner six';
      $('banner-main').textContent = '+6';
      $('banner-sub').textContent = 'SIXER!';
    } else if (rev.runs === 4) {
      banner.className = 'reveal-banner run';
      $('banner-main').textContent = '+4';
      $('banner-sub').textContent = 'FOUR!';
    } else {
      banner.className = 'reveal-banner run';
      $('banner-main').textContent = `+${rev.runs}`;
      $('banner-sub').textContent = rev.runs === 1 ? 'SINGLE' : 'RUNS';
    }
  }

  function applyStaticArenaHeaders() {
    const youBat = state.batterId === myId;
    const oppName = state.opponent?.name || 'Opponent';
    $('sb-innings').textContent = state.innings === 1 ? '1ST INNINGS' : '2ND INNINGS (CHASE)';
    $('sb-role-banner').textContent = youBat ? '🏏 YOU ARE BATTING' : '🎯 YOU ARE BOWLING';
    $('sb-role-banner').className = `role-banner${youBat ? '' : ' bowling'}`;
    $('sb-room-pill').textContent = mode === 'bot' ? 'VS BOT' : `ROOM ${state.code}`;
    $('sb-meta').textContent = settingsLabel(state.settings);
    $('sb-bat-name').textContent = `🏏 ${youBat ? state.you.name : oppName}`;
    $('sb-bowl-name').textContent = `🎯 ${youBat ? oppName : state.you.name}`;
    $('arena-you-name').textContent = state.you.name;
    $('arena-you-role').textContent = youBat ? 'BAT' : 'BOWL';
    $('arena-you-role').className = `role-tag${youBat ? '' : ' bowl'}`;
    $('arena-opp-name').textContent = oppName;
    $('arena-opp-role').textContent = youBat ? 'BOWL' : 'BAT';
    $('arena-opp-role').className = `role-tag${youBat ? ' bowl' : ''}`;
  }

  function runBallRevealSequence(rev, onComplete = null) {
    lastRevealSeq = rev.seq;
    clearRevealTimers();
    isAnimatingReveal = true;

    const youHandEl = $('arena-you-hand');
    const oppHandEl = $('arena-opp-hand');
    const banner = $('reveal-banner');
    const vsCenter = $('vs-center');
    const countEl = $('countdown-badge');

    // Capture scoreboard snapshot so we don't spoil outcome during 3-2-1 shake!
    const snapRuns = state.currentRuns;
    const snapWickets = state.currentWickets;
    const snapBalls = state.currentBalls;
    const snapTarget = state.target;
    const snapInnings = state.innings;
    const snapSettings = state.settings;
    const snapBatterId = state.batterId;

    $('controls-hint').innerHTML = '🥁 <strong>3... 2... 1... THROW!</strong>';
    syncHandButtons('game-hand-picker', submitGamePick, null, true);

    banner.classList.add('hidden');
    vsCenter.classList.add('hidden');
    countEl.classList.remove('hidden');

    youHandEl.innerHTML = HAND_SVG.get(0);
    youHandEl.className = 'hand-stage windup-left';
    oppHandEl.innerHTML = HAND_SVG.get(0, true);
    oppHandEl.className = 'hand-stage windup-right';
    $('arena-you-status').textContent = 'Shaking...';
    $('arena-opp-status').textContent = 'Shaking...';

    const pulseCount = (num, step) => {
      countEl.textContent = String(num);
      countEl.classList.remove('pulse');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => countEl.classList.add('pulse'));
      });
      SFX.tick(step);
    };

    // Smooth 3-beat countdown: 0.75s per beat = 2.25s wind-up + reveal hold (~2.9s total)
    pulseCount(3, 0);
    revealTimers.push(setTimeout(() => pulseCount(2, 1), 750));
    revealTimers.push(setTimeout(() => pulseCount(1, 2), 1500));

    revealTimers.push(setTimeout(() => {
      renderRevealCards(rev, youHandEl, oppHandEl, banner, vsCenter, countEl);
      playOutcomeFX(rev, youHandEl, oppHandEl);
      updateScoreboardNumbers(snapRuns, snapWickets, snapBalls, snapTarget, snapInnings, snapSettings, true);
      renderBallTicker(snapBatterId, true);
    }, 2250));

    revealTimers.push(setTimeout(() => {
      isAnimatingReveal = false;
      if (onComplete) {
        onComplete();
      } else if (state && state.phase === 'playing') {
        renderGame();
      }
    }, 2900));
  }

  function renderGame() {
    showScreen('game');
    const rev = state.lastReveal;
    const isNewReveal = rev && rev.seq !== lastRevealSeq;

    applyStaticArenaHeaders();

    if (isNewReveal) {
      runBallRevealSequence(rev);
      return;
    }

    if (isAnimatingReveal) return;

    updateScoreboardNumbers(
      state.currentRuns, state.currentWickets, state.currentBalls,
      state.target, state.innings, state.settings, false
    );

    const youBat = state.batterId === myId;
    const youHandEl = $('arena-you-hand');
    const oppHandEl = $('arena-opp-hand');
    const banner = $('reveal-banner');
    const vsCenter = $('vs-center');
    const countEl = $('countdown-badge');

    if (countEl) countEl.classList.add('hidden');

    const showLockedState = state.youPicked || state.oppPicked || !rev;
    if (showLockedState) {
      youHandEl.innerHTML = HAND_SVG.get(state.youPicked ? state.youPickValue : 0);
      youHandEl.className = `hand-stage${state.youPicked ? ' locked' : ' waiting'}`;
      $('arena-you-status').textContent = state.youPicked ? `Locked: ${state.youPickValue} ✓` : 'Pick your hand (1–6)';
      $('arena-you-status').className = `pick-indicator${state.youPicked ? ' ready' : ''}`;

      oppHandEl.innerHTML = HAND_SVG.get(0, true);
      oppHandEl.className = `hand-stage${state.oppPicked ? ' locked' : ' waiting'}`;
      $('arena-opp-status').textContent = state.oppPicked ? 'Locked ✓ (Hidden)' : 'Thinking...';
      $('arena-opp-status').className = `pick-indicator${state.oppPicked ? ' ready' : ''}`;

      if (!rev) {
        banner.classList.add('hidden');
        vsCenter.classList.remove('hidden');
      }
    } else {
      renderRevealCards(rev, youHandEl, oppHandEl, banner, vsCenter, countEl);
    }

    renderBallTicker(state.batterId, false);

    $('controls-hint').innerHTML = state.youPicked
      ? '🔒 Locked! Waiting for opponent to throw...'
      : (youBat
        ? 'Tap a hand to <strong>score runs</strong> (keys <strong>1–6</strong>)'
        : 'Guess their number to get them <strong>OUT!</strong> (keys <strong>1–6</strong>)');

    syncHandButtons('game-hand-picker', submitGamePick, state.youPickValue, state.youPicked);
  }

  function submitGamePick(val) {
    if (!state || state.phase !== 'playing' || state.youPicked || isAnimatingReveal) return;
    if (mode === 'bot') {
      SFX.lock();
      botHandleGamePick(val);
    } else if (sendWS({ type: 'pick', value: val })) {
      SFX.lock();
      state.youPicked = true;
      state.youPickValue = val;
      syncHandButtons('game-hand-picker', submitGamePick, val, true);
      $('arena-you-status').textContent = `Locked: ${val} ✓`;
      $('arena-you-status').className = 'pick-indicator ready';
      $('arena-you-hand').innerHTML = HAND_SVG.get(val);
      $('arena-you-hand').className = 'hand-stage locked';
      $('controls-hint').innerHTML = '🔒 Locked! Waiting for opponent to throw...';
    }
  }

  function renderBreakWithFinalReveal() {
    const rev = state.lastReveal;
    if (rev && rev.seq !== lastRevealSeq) {
      showScreen('game');
      applyStaticArenaHeaders();
      runBallRevealSequence(rev, () => {
        if (state && state.phase === 'innings_break') renderBreak();
      });
      return;
    }
    if (isAnimatingReveal) return;
    renderBreak();
  }

  function renderBreak() {
    clearRevealTimers();
    showScreen('break');
    const sum = state.firstInningsSummary;
    const youBatted = sum.batterId === myId;
    if (state.lastReveal && state.lastReveal.seq !== lastRevealSeq) {
      lastRevealSeq = state.lastReveal.seq;
      playBallSfx(state.lastReveal);
    }
    lastRenderedRuns = 0;
    lastRenderedWickets = 0;
    $('break-title').textContent = youBatted ? 'Your Innings Complete!' : `${state.opponent?.name}'s Innings Complete!`;
    $('break-score').textContent = `${sum.runs}/${sum.wickets}`;
    $('break-reason').textContent = `${sum.reason} • ${formatOvers(sum.balls)} OVERS`;
    $('break-target').textContent = sum.target;
    $('break-desc').textContent = youBatted
      ? `Now it's your turn to BOWL and defend ${sum.runs} runs!`
      : `Now it's your turn to BAT and chase ${sum.target} runs!`;
    $('btn-start-2nd').disabled = false;
  }

  function renderResultWithFinalReveal() {
    const rev = state.lastReveal;
    if (rev && rev.seq !== lastRevealSeq) {
      showScreen('game');
      applyStaticArenaHeaders();
      runBallRevealSequence(rev, () => {
        if (state && state.phase === 'finished') renderResult();
      });
      return;
    }
    if (isAnimatingReveal) return;
    renderResult();
  }

  function renderResult() {
    clearRevealTimers();
    showScreen('result');
    const youWon = state.winnerId === myId;
    const isTie = state.isTie;
    const raysEl = $('trophy-rays');

    const resultKey = `${state.code}-${state.winnerId}-${state.isTie}-${state.stats?.[state.you?.id]?.runs ?? 0}-${state.stats?.[state.opponent?.id]?.runs ?? 0}`;
    const isFirstRender = resultKey !== lastRenderedResultKey;
    if (isFirstRender) lastRenderedResultKey = resultKey;

    if (isTie) {
      $('result-trophy').textContent = '🤝';
      if (raysEl) raysEl.classList.remove('hidden-rays');
      $('result-headline').textContent = "IT'S A TIE!";
      $('result-subtitle').textContent = 'What a thrilling nail-biter!';
      if (isFirstRender) SFX.four();
    } else if (youWon) {
      $('result-trophy').textContent = '🏆';
      if (raysEl) raysEl.classList.remove('hidden-rays');
      $('result-headline').textContent = 'YOU WIN!';
      $('result-subtitle').textContent = 'Awesome hand cricket skills!';
      if (isFirstRender) {
        SFX.win();
        fireConfetti(110);
        trackUiTimer(() => {
          if (state && state.phase === 'finished') fireConfetti(60, ['#fde047', '#34d399', '#ffffff']);
        }, 480);
      }
    } else {
      $('result-trophy').textContent = '😅';
      if (raysEl) raysEl.classList.add('hidden-rays');
      $('result-headline').textContent = `${state.opponent?.name || 'Opponent'} WINS!`;
      $('result-subtitle').textContent = 'Rematch and take revenge!';
      if (isFirstRender) SFX.lose();
    }

    const renderCard = (player, isWinner) => {
      const s = state.stats[player.id] || { runs: 0, ballsFaced: 0, wicketsLost: 0, fours: 0, sixes: 0, wicketsTaken: 0 };
      const sr = s.ballsFaced > 0 ? Math.round((s.runs / s.ballsFaced) * 100) : 0;
      return `
        <div class="stat-card${isWinner ? '' : ' loser'}">
          <h4>${isWinner ? '👑 ' : ''}${escapeHtml(player.name)}${player.id === myId ? ' (You)' : ''}</h4>
          <div class="stat-row"><span>Runs</span><strong>${s.runs}/${s.wicketsLost}</strong></div>
          <div class="stat-row"><span>Balls Faced</span><strong>${s.ballsFaced}</strong></div>
          <div class="stat-row"><span>Strike Rate</span><strong>${sr}</strong></div>
          <div class="stat-row"><span>4s / 6s</span><strong>${s.fours} / ${s.sixes}</strong></div>
          <div class="stat-row"><span>Wickets Taken</span><strong>${s.wicketsTaken}</strong></div>
        </div>
      `;
    };

    $('result-stats').innerHTML =
      renderCard(state.you, state.winnerId === state.you.id) +
      renderCard(state.opponent, state.winnerId === state.opponent.id);

    if (mode === 'bot') {
      $('rematch-status').textContent = '';
      $('btn-rematch').disabled = false;
      $('btn-rematch').textContent = '🔄 Play Again';
    } else {
      $('btn-rematch').disabled = state.youVotedRematch;
      $('btn-rematch').textContent = state.youVotedRematch ? 'Waiting for opponent...' : '🔄 Rematch';
      $('rematch-status').textContent = state.rematchCount > 0 ? `${state.rematchCount}/2 players ready for rematch` : '';
    }
  }

  // ---------------- Modal Controls ----------------
  function openRulesModal() {
    SFX.click();
    lastFocusedBeforeModal = document.activeElement;
    $('rules-modal').classList.remove('hidden');
    $('btn-close-rules').focus();
  }

  function closeRulesModal() {
    SFX.click();
    $('rules-modal').classList.add('hidden');
    lastFocusedBeforeModal?.focus?.();
  }

  // ---------------- Event Wiring ----------------
  $('hero-hand-left').innerHTML = HAND_SVG.get(4);
  $('hero-hand-right').innerHTML = HAND_SVG.get(6, true);

  try {
    const savedName = localStorage.getItem('hc_name');
    if (savedName) $('player-name').value = savedName;
  } catch { /* ignore */ }
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) $('room-code-input').value = urlRoom.trim().toUpperCase().slice(0, 4);

  $('btn-create').addEventListener('click', () => {
    if (pendingMatchAction) return;
    SFX.click();
    mode = 'online';
    myId = wsId;
    setMatchActionsBusy(true);
    if (!sendWS({ type: 'create_room', name: getPlayerName(), settings: getSettings() })) {
      setMatchActionsBusy(false);
    }
  });

  $('btn-quick').addEventListener('click', () => {
    if (pendingMatchAction) return;
    SFX.click();
    mode = 'online';
    myId = wsId;
    setMatchActionsBusy(true);
    if (!sendWS({ type: 'quick_match', name: getPlayerName(), settings: getSettings() })) {
      setMatchActionsBusy(false);
    }
  });

  $('btn-join').addEventListener('click', () => {
    if (pendingMatchAction) return;
    SFX.click();
    const code = $('room-code-input').value.trim().toUpperCase();
    if (code.length < 4) {
      showToast('Enter a 4-letter room code.', true);
      return;
    }
    mode = 'online';
    myId = wsId;
    setMatchActionsBusy(true);
    if (!sendWS({ type: 'join_room', name: getPlayerName(), code })) {
      setMatchActionsBusy(false);
    }
  });

  $('room-code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-join').click();
  });

  $('btn-bot').addEventListener('click', () => {
    SFX.click();
    startBotMatch();
  });

  $('btn-copy-code').addEventListener('click', () => {
    if (!state) return;
    SFX.click();
    copyTextSafe(state.code, `Copied room code: ${state.code}`);
  });

  $('btn-copy-link').addEventListener('click', () => {
    if (!state) return;
    SFX.click();
    const link = `${location.origin}${location.pathname}?room=${state.code}`;
    copyTextSafe(link, 'Invite link copied! Send it to your friend.');
  });

  function goHome() {
    SFX.click();
    clearAllTimers();
    setMatchActionsBusy(false);
    if (mode === 'online') {
      if (inQueue) sendWS({ type: 'cancel_queue' });
      if (state) sendWS({ type: 'leave_room' });
    }
    inQueue = false;
    state = null;
    lastRevealSeq = -1;
    resetMatchVisualTrackers();
    showScreen('home');
  }

  $('btn-lobby-bot').addEventListener('click', () => {
    SFX.click();
    if (inQueue) sendWS({ type: 'cancel_queue' });
    inQueue = false;
    startBotMatch();
  });
  $('btn-cancel-lobby').addEventListener('click', goHome);
  $('btn-leave-toss').addEventListener('click', goHome);
  $('btn-leave-game').addEventListener('click', goHome);
  $('btn-home').addEventListener('click', goHome);
  $('btn-logo').addEventListener('click', () => {
    if (!state && !inQueue) {
      SFX.click();
      showScreen('home');
      return;
    }
    if (confirm('Leave current match and go home?')) goHome();
  });

  // Toss buttons
  document.querySelectorAll('[data-toss-call]').forEach((btn) => {
    btn.addEventListener('click', () => {
      SFX.click();
      const call = btn.dataset.tossCall;
      if (mode === 'bot') {
        botHandleTossCall(call);
      } else if (sendWS({ type: 'toss_call', call })) {
        document.querySelectorAll('[data-toss-call]').forEach((b) => (b.disabled = true));
      }
    });
  });

  document.querySelectorAll('[data-toss-decision]').forEach((btn) => {
    btn.addEventListener('click', () => {
      SFX.click();
      const choice = btn.dataset.tossDecision;
      if (mode === 'bot') {
        botBeginInnings(1, choice === 'bat' ? 'you' : 'bot', choice === 'bat' ? 'bot' : 'you');
      } else if (sendWS({ type: 'toss_decision', choice })) {
        document.querySelectorAll('[data-toss-decision]').forEach((b) => (b.disabled = true));
      }
    });
  });

  $('btn-start-2nd').addEventListener('click', () => {
    SFX.click();
    if (mode === 'bot') {
      botBeginInnings(2, state.bowlerId, state.batterId);
    } else if (sendWS({ type: 'start_second_innings' })) {
      $('btn-start-2nd').disabled = true;
    }
  });

  $('btn-rematch').addEventListener('click', () => {
    SFX.click();
    if (mode === 'bot') {
      startBotMatch();
    } else if (sendWS({ type: 'rematch' })) {
      $('btn-rematch').disabled = true;
    }
  });

  // Reactions
  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const emoji = btn.dataset.emoji;
      if (mode === 'bot') {
        spawnReaction(emoji, 'You');
        SFX.click();
        if (Math.random() < 0.45) {
          trackUiTimer(() => {
            if (mode === 'bot' && state) {
              spawnReaction(['😄', '🔥', '😎', '🏏'][Math.floor(Math.random() * 4)], 'CricBot');
            }
          }, 600);
        }
      } else {
        sendWS({ type: 'reaction', emoji });
      }
    });
  });

  // Keyboard shortcuts: 1-6 for hands, Escape to close Rules modal
  window.addEventListener('keydown', (e) => {
    const modalOpen = !$('rules-modal').classList.contains('hidden');
    if (e.key === 'Escape' && modalOpen) {
      closeRulesModal();
      return;
    }
    if (modalOpen || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
    if (!['1', '2', '3', '4', '5', '6'].includes(e.key)) return;
    const n = Number(e.key);
    if (!state) return;
    if (state.phase === 'playing' && !state.youPicked && !isAnimatingReveal) {
      submitGamePick(n);
    } else if (state.phase === 'toss_throw' && !state.toss.youPicked) {
      submitTossPick(n);
    }
  });

  // Sound & Rules
  $('btn-mute').addEventListener('click', () => {
    const muted = SFX.toggleMute();
    $('btn-mute').textContent = muted ? '🔇' : '🔊';
    $('btn-mute').setAttribute('aria-pressed', String(muted));
    $('btn-mute').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
    if (!muted) SFX.click();
  });
  $('btn-rules').addEventListener('click', openRulesModal);
  $('btn-close-rules').addEventListener('click', closeRulesModal);
  $('rules-modal').addEventListener('click', (e) => {
    if (e.target === $('rules-modal')) closeRulesModal();
  });

  // ---------------- PWA Install & Service Worker ----------------
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $('btn-install')?.classList.remove('hidden');
  });
  $('btn-install')?.addEventListener('click', async () => {
    SFX.click();
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    try { await deferredInstallPrompt.userChoice; } catch { /* ignore */ }
    deferredInstallPrompt = null;
    $('btn-install')?.classList.add('hidden');
  });
  window.addEventListener('appinstalled', () => {
    $('btn-install')?.classList.add('hidden');
    showToast('Hand Cricket installed! 🎉');
  });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // Allow setting custom server URL in native APK by tapping the Offline badge
  $('conn-badge')?.addEventListener('click', () => {
    const isNative = Boolean(window.Capacitor?.isNativePlatform?.() || location.protocol === 'capacitor:');
    if (!isNative && ws && ws.readyState === WebSocket.OPEN) return;
    const current = (() => { try { return localStorage.getItem('hc_server_url') || ''; } catch { return ''; } })();
    const entered = prompt('Enter your live Hand Cricket server URL (e.g. https://hand-cricket.onrender.com):', current);
    if (entered === null) return;
    try {
      const clean = entered.trim().replace(/\/$/, '');
      if (clean) localStorage.setItem('hc_server_url', clean);
      else localStorage.removeItem('hc_server_url');
    } catch { /* ignore */ }
    if (ws) { try { ws.close(); } catch { /* ignore */ } ws = null; }
    connectWS();
  });

  // Boot
  connectWS();
})();
