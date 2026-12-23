// Each illustration is self-contained, including when all six appear together.
const spark = (x, y, color = '#ffcb36', size = 1) =>
  `<path transform="translate(${x} ${y}) scale(${size})" fill="${color}" stroke-width="3"
    d="M0-13Q2-2 11 0Q2 2 0 13Q-2 2-11 0Q-2-2 0-13Z"/>`

const smile = (x, angle, color) => `
  <g transform="translate(${x} 69) rotate(${angle})">
    <circle r="26" fill="${color}"/>
    <path d="M-7-8v6M7-8v6" stroke-width="5"/>
    <path d="M-10 6q10 15 20 0"/>
  </g>`

const pictures = {
  detective: `
    <g transform="rotate(-44 48 48)">
      <rect x="41" y="77" width="14" height="19" fill="#fffdf5"/>
      <rect x="37" y="89" width="22" height="36" rx="8" fill="#ff5944"/>
      <path d="M38 99h20"/>
    </g>
    <circle cx="48" cy="48" r="37" fill="#ffcb36"/>
    <circle cx="48" cy="48" r="29" fill="#a7d6ff" stroke-width="3"/>
    <path d="M26 48Q48 20 70 48Q48 76 26 48Z" fill="#fffdf5" stroke-width="3"/>
    <circle cx="49" cy="48" r="9" fill="#1b2134"/>
    <circle cx="52" cy="45" r="3" fill="#fffdf5" stroke="none"/>
    ${spark(99, 29, '#fffdf5')}${spark(25, 96, '#72dfbe', .8)}`,
  mystery: `
    <g transform="rotate(-11 60 60)">
      <path d="M22 18Q60 34 98 18C101 64 85 104 60 106C35 104 19 64 22 18Z" fill="#fffdf5"/>
      <path d="M22 18Q60 34 98 18C99 35 97 48 94 60Q77 69 60 60Q43 69 26 60Q21 39 22 18Z" fill="#b393fd"/>
      <path d="M33 43Q47 39 53 53Q38 58 33 43ZM87 43Q73 39 67 53Q82 58 87 43Z" fill="#1b2134"/>
      <path d="M43 72Q60 81 77 72Q60 105 43 72Z" fill="#ff5944" stroke-width="3"/>
    </g>
    ${spark(20, 84)}${spark(102, 47, '#fffdf5', .85)}`,
  book: `
    <g transform="rotate(-6 60 63)">
      <path d="M11 33H109V96Q85 89 66 99Q60 105 54 99Q35 89 11 96Z" fill="#ff5944"/>
      <path d="M18 24Q39 19 60 33Q81 19 102 24V85Q81 80 60 94Q39 80 18 85ZM60 33V94" fill="#fffdf5"/>
      <path d="M29 40q10 0 20 5M29 53q10 0 20 5M29 66q10 0 20 5M71 58q10-5 20-5M71 71q10-5 15-5" stroke-width="3"/>
      <path d="M76 25Q83 23 90 23V45L83 40L76 46Z" fill="#72dfbe" stroke-width="3"/>
    </g>
    ${spark(46, 17)}${spark(101, 100, '#fffdf5', .8)}`,
  oracle: `
    <circle cx="60" cy="50" r="39" fill="#ccb3ff"/>
    <path d="M32 46Q34 30 50 24" stroke="#fffdf5" stroke-width="6"/>
    <path d="M51 34C39 57 62 72 80 59C70 82 40 77 39 54Q39 41 51 34Z" fill="#fffdf5" stroke-width="3"/>
    ${spark(68, 40)}
    <path d="M34 79Q60 89 86 79L97 103Q60 112 23 103Z" fill="#ffcb36"/>
    <path d="M31 87Q60 96 89 87" stroke-width="3"/>
    ${spark(101, 21, '#fffdf5', .88)}${spark(15, 73, '#72dfbe', .78)}`,
  duo: `
    <path d="M30 32L43 32L50 21L59 42L68 16L76 30H90"/>
    ${smile(34, 12, '#ffcb36')}${smile(86, -12, '#ffab97')}
    ${spark(60, 96, '#fffdf5', .88)}`,
  suspect: `
    <g transform="rotate(5 60 60)">
      <path d="M18 30Q28 19 46 27M74 27Q92 19 102 30" stroke-width="7"/>
      <path d="M47 54Q60 42 73 54"/>
      <g fill="#a7d6ff" stroke-width="5">
        <circle cx="32" cy="54" r="20"/><circle cx="88" cy="54" r="20"/>
      </g>
      <path d="M22 55Q22 46 31 44M78 55Q78 46 87 44" stroke="#fffdf5" stroke-width="5"/>
      <path d="M60 83C42 58 30 105 15 81C19 108 49 103 60 91C71 103 101 108 105 81C90 105 78 58 60 83Z" fill="#1b2134"/>
      <path d="M56 59Q42 79 60 79Q78 79 64 59" fill="#ffab97" stroke-width="3"/>
    </g>
    ${spark(63, 18)}${spark(105, 78, '#fffdf5', .75)}`,
}

export function medal(kind) {
  if (!Object.hasOwn(pictures, kind)) return ''
  return `<svg xmlns="http://www.w3.org/2000/svg" class="medal" viewBox="0 0 120 120" aria-hidden="true"
    fill="none" stroke="#1b2134" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
    ${pictures[kind]}</svg>`
}
