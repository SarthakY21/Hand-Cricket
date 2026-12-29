// Bold, high-contrast, unmistakable SVG hand gestures for Hand Cricket
// 0 = Closed Fist (waiting / wind-up shake)
// 1..5 = 1 to 5 fingers
// 6 = Big clear Thumbs Up (Classic Hand Cricket Sixer!)

window.HAND_SVG = (() => {
  const skin = '#f8caa2';
  const skinShade = '#e3a577';
  const nail = '#fff4ea';
  const stroke = '#2b1810';
  const cuff = '#1e293b';
  const cuffTrim = '#34d399';

  function wrap(inner, flip = false) {
    const transform = flip ? 'transform="translate(120,0) scale(-1,1)"' : '';
    return `<svg viewBox="0 0 120 120" class="hand-svg" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g ${transform} stroke="${stroke}" stroke-width="3.6" stroke-linejoin="round" stroke-linecap="round">
        ${inner}
      </g>
    </svg>`;
  }

  const palmBase = `
    <rect x="33" y="96" width="54" height="17" rx="6" fill="${cuff}"/>
    <line x1="36" y1="101" x2="84" y2="101" stroke="${cuffTrim}" stroke-width="2.5"/>
    <path d="M31 62 Q30 49 43 49 L77 49 Q90 49 89 64 L85 88 Q83 98 60 98 Q37 98 34 88 Z" fill="${skin}"/>
  `;

  function finger(x, yTop, h, w = 13.5) {
    return `<rect x="${x}" y="${yTop}" width="${w}" height="${h}" rx="${w / 2}" fill="${skin}"/>
            <rect x="${x + 2.8}" y="${yTop + 3.2}" width="${w - 5.6}" height="8" rx="3" fill="${nail}" stroke="none"/>
            <line x1="${x + 3}" y1="${yTop + 17}" x2="${x + w - 3}" y2="${yTop + 17}" stroke="${skinShade}" stroke-width="2.2"/>`;
  }

  function curled(x, y = 49, w = 13.5) {
    return `<rect x="${x}" y="${y}" width="${w}" height="19" rx="6" fill="${skinShade}"/>`;
  }

  const gestures = {
    0: () => wrap(`
      <rect x="31" y="96" width="58" height="17" rx="6" fill="${cuff}"/>
      <line x1="34" y1="101" x2="86" y2="101" stroke="${cuffTrim}" stroke-width="2.5"/>
      <path d="M27 59 Q27 38 47 38 L76 38 Q94 38 94 59 L89 87 Q85 98 60 98 Q35 98 31 87 Z" fill="${skin}"/>
      ${curled(29, 41, 14.5)}
      ${curled(44.5, 38, 14.5)}
      ${curled(60, 38, 14.5)}
      ${curled(75.5, 41, 14.5)}
      <path d="M25 68 Q29 53 45 58 L64 65 Q70 70 63 77 Q51 80 33 76 Z" fill="${skin}"/>
    `),

    1: () => wrap(`
      ${palmBase}
      ${finger(35, 8, 46, 15)}
      ${curled(52, 49, 13)}
      ${curled(65.5, 50, 12.5)}
      ${curled(77, 53, 11.5)}
      <path d="M26 67 Q33 55 49 61 L59 68 Q60 76 48 79 L32 76 Z" fill="${skin}"/>
    `),

    2: () => wrap(`
      ${palmBase}
      ${finger(37, 10, 44, 14.5)}
      ${finger(54, 8, 46, 14.5)}
      ${curled(68.5, 51, 12)}
      ${curled(78.5, 54, 11)}
      <path d="M26 67 Q35 55 51 62 L61 69 Q61 76 49 79 L32 76 Z" fill="${skin}"/>
    `),

    3: () => wrap(`
      ${palmBase}
      ${finger(32, 14, 40, 13.5)}
      ${finger(48, 8, 46, 14)}
      ${finger(64, 13, 41, 13.5)}
      ${curled(77.5, 52, 11.5)}
      <path d="M26 68 Q38 56 54 63 L65 70 Q64 78 51 80 L32 76 Z" fill="${skin}"/>
    `),

    4: () => wrap(`
      ${palmBase}
      ${finger(29, 18, 38, 13.5)}
      ${finger(44.5, 8, 46, 13.5)}
      ${finger(60, 8, 46, 13.5)}
      ${finger(75.5, 17, 39, 13.5)}
      <path d="M26 68 Q40 57 60 65 L70 72 Q68 79 52 80 L32 76 Z" fill="${skin}"/>
    `),

    5: () => wrap(`
      <path d="M12 58 Q6 47 16 42 Q24 39 34 54 L42 66 L30 78 Z" fill="${skin}"/>
      ${palmBase}
      ${finger(29, 18, 38, 13.5)}
      ${finger(44.5, 8, 46, 13.5)}
      ${finger(60, 8, 46, 13.5)}
      ${finger(75.5, 17, 39, 13.5)}
      <path d="M35 68 Q46 79 62 81" fill="none" stroke="${skinShade}" stroke-width="2.5"/>
    `),

    // BIG, UNMISTAKABLE CENTERED THUMBS UP = 6 RUNS!
    6: () => wrap(`
      <circle cx="60" cy="30" r="24" fill="#fbbf24" opacity="0.22" stroke="none"/>
      <rect x="16" y="48" width="18" height="54" rx="7" fill="${cuff}"/>
      <line x1="28" y1="53" x2="28" y2="97" stroke="#fbbf24" stroke-width="3"/>
      <path d="M33 49 L48 49
               L51 20 Q53 6 66 8 Q77 10 74 28 L69 44
               L91 44 Q104 44 104 54 Q104 61 96 63
               Q104 66 103 74 Q102 81 94 82
               Q100 86 98 94 Q95 101 83 101
               L33 101 Z" fill="${skin}"/>
      <rect x="55" y="12" width="12" height="10" rx="4" fill="${nail}" stroke="none"/>
      <line x1="72" y1="62" x2="96" y2="62" stroke="${skinShade}" stroke-width="2.8"/>
      <line x1="71" y1="80" x2="94" y2="80" stroke="${skinShade}" stroke-width="2.8"/>
      <line x1="70" y1="92" x2="92" y2="92" stroke="${skinShade}" stroke-width="2.6"/>
      <path d="M68 44 Q62 56 68 62" fill="none" stroke="${stroke}" stroke-width="2.8"/>
    `),
  };

  function get(num, flip = false) {
    const key = [0, 1, 2, 3, 4, 5, 6].includes(num) ? num : 0;
    const svg = gestures[key]();
    if (!flip) return svg;
    return svg.replace('<g ', '<g transform="translate(120,0) scale(-1,1)" ');
  }

  return { get };
})();
