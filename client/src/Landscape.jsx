// Original railway postcard. Scale repeated details in the same coordinate
// system as the bridge so the illustration works from phone to desktop.
function Pines({ x, y, scale = 1, color }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`} fill={color}>
    {[[-25, 0.57], [0, 1], [23, 0.71]].map(([dx, size]) =>
      <path key={dx} transform={`translate(${dx} 0) scale(${size})`}
        d="M0-127-17-79-9-82-24-44-14-48-33-6-3-11-3 11H4V-11L32-7 14-50 25-44 10-84 17-78Z" />)}
  </g>;
}

function Village({ x, y, scale }) {
  return <g transform={`translate(${x} ${y}) scale(${scale})`}>
    {[[0, 0], [29, -6], [54, 1], [96, -14]].map(([left, top]) =>
      <g key={left} transform={`translate(${left} ${top})`}>
        <path d="M0 4V-9L10-19 19-9V4Z" fill="#fff3cd" />
        <path d="M19-9H42V4H19Z" fill="#ffc894" />
        <path d="M9-20H33L45-8H19Z" fill="#c35539" />
        <path d="M7 4V-5H12V4M24-5H28V0H24M33-5H37V0H33" fill="#14595b" />
      </g>)}
  </g>;
}

function Train() {
  return <g transform="translate(0 310)">
    {[-47, 105, 257, 409].map((x, i) => <g key={x} transform={`translate(${x})`}>
      <path fill="#153e41" d="M0-8H155V-2H0Z" />
      <rect x="7" y="-7" width="26" height="7" rx="3" fill="#193c3e" />
      <rect x="111" y="-7" width="26" height="7" rx="3" fill="#193c3e" />
      <path d={i === 3 ? 'M0-51H102Q115-51 128-33L143-16Q149-5 134-5H0Z' : 'M0-51H149V-5H0Z'} fill="#df593a" />
      <path d={i === 3 ? 'M0-44H114L138-22H0Z' : 'M0-44H149V-22H0Z'} fill="#ffedc5" />
      <path d="M0-12H137" stroke="#ffae75" strokeWidth="3" />
      {Array.from({length:i === 3 ? 5 : 7}, (_, n) => <g key={n} transform={`translate(${8 + n * 19} -40)`}>
        <rect width="14" height="14" rx="2" fill="#214c50" />
        <path d="M1 11V2H12Z" fill="#42736a" />
        {n === 2 && <path d="M2 14Q2 8 7 9a3 3 0 1 1 2 0Q13 9 13 14" fill="#123638" />}
      </g>)}
      {i === 3 ? <path d="M108-41H121L134-26H110Z" fill="#113e40" /> :
        <path d="M139-43V-7" stroke="#a9402a" strokeWidth="2" />}
    </g>)}
  </g>;
}

export default function Landscape({ compact = false, postcard = false }) {
  const viewBox = postcard ? '0 -12 800 555' : compact ? '0 68 800 384' : '0 0 800 555';
  return <svg className="landscape" viewBox={viewBox} preserveAspectRatio="xMidYMin slice" fill="none" aria-hidden="true">
    <circle cx="587" cy="171" r="108" fill="#ffb35b" />
    <path d="M-20 82H217Q211 60 182 65Q170 42 141 55C118 12 58 26 53 62Q29 51 16 70H-20M656 119H840V59Q755 39 744 89Q725 78 709 103Q681 95 656 119M307 164H489Q469 152 434 151Q415 127 393 148Q371 138 360 153Z" fill="#fff6d9" />
    <g stroke="#215854" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M247 106q17-1 24 10 1-13 16-18m8-24q11-2 16 7 4-10 15-12m-4 48q10-1 17 7 1-9 13-13" />
      <path d="M702 42q8 1 12 6 4-7 11-8" />
    </g>
    <path d="M0 185 84 159 151 188 218 166 298 208 375 193 402 202 481 153 508 162 555 125 608 156 639 144 725 196 800 179V350H0" fill="#e1bb85" />
    <path d="m409 201 71-48 27 10 48-38 48 30-46-13-31 26-13-2-31 12-9-10Z" fill="#ffeabe" />
    <path d="M0 126Q70 91 144 153T302 204Q371 186 433 221T590 219T801 142V365H0" fill="#96b69a" />
    <path d="M0 183Q125 148 213 222T433 267Q467 267 542 243T800 182V355H0Z" fill="#659986" />
    <Village x={486} y={253} scale={0.68} /><Village x={672} y={210} scale={0.62} />
    <path d="M0 183Q91 168 184 225Q283 278 437 289Q567 258 623 225T800 188V439H0" fill="#337a6d" />
    <path d="M0 295Q287 353 451 309T800 257V555H0Z" fill="#94d2ba" />
    <path d="M800 256Q663 264 525 302L212 349Q340 339 408 348Q491 358 453 386Q445 396 328 408L148 458Q270 448 464 444Q638 450 670 461Q701 477 408 507L343 555H800Z" fill="#fce5a7" />
    <path d="M801 222Q652 248 571 315Q507 360 651 362Q770 363 731 379L530 411Q704 405 801 442" fill="#4a927b" />
    <Pines x={678} y={302} scale={0.66} color="#327266" />
    <Village x={624} y={336} scale={1} />
    <path d="M800 278Q705 304 652 334L567 356Q657 342 800 354" fill="#27695e" />
    <path d="M0 166Q77 175 207 267L325 320 0 401Z" fill="#195c54" />
    <Pines x={124} y={270} scale={0.82} color="#195c54" />
    <Pines x={52} y={281} scale={1.36} color="#195c54" />
    <g stroke="#477669" strokeWidth="1.8">
      <path d="M98 308V194m-19 10h36m268 104v-86m-17 8h35M-2 196Q53 212 98 204Q230 245 383 230Q510 265 637 225"/>
    </g>
    <Train />
    <path d="M-10 310H653V332H-10" fill="#234b46" />
    {[-30,102,234,366,498].map(x => <g key={x} transform={`translate(${x} 328)`}>
      <path d="M0 0H132V146H116V85A51 66 0 0 0 16 85V146H0Z" fill="#8f5f48" />
      <path d="M0 0H132V131H123V76A56 63 0 0 0 9 76V131H0Z" fill="#cd9161" />
      <path d="M-6 81H11V87H-6Zm3-79h18v5h-18Z" fill="#79553f" />
    </g>)}
    <path d="M0 310H646M0 322H640" stroke="#162f33" strokeWidth="4" />
    <path d="M0 327Q35 313 76 334T142 369Q186 387 246 400T324 425L386 447H0M800 288Q652 252 608 312T546 396Q592 391 641 410L800 389" fill="#144e4b" />
    <path d="M800 329Q733 340 679 390T523 444L381 479 800 531" fill="#327c68" />
    <path d="M317 473h65l-20 4h-44ZM419 478h95l-19 5h-83ZM348 496h40l-12 3h-45ZM380 513h72l-15 4h-77Z" fill="#ffefc0" />
    <g fill="#194846"><path d="M437 467h37l-7 6h-22ZM453 461q4-9 8 2v5h-10Z" /><circle cx="457" cy="457" r="3" /></g>
    <path d="M0 374Q129 394 180 444L427 555H0M800 399Q661 415 623 481T485 555H800" fill="#0e4946" />
    <Pines x={747} y={441} scale={2.05} color="#0e4946" />
    <Pines x={647} y={471} scale={1.04} color="#0e4946" />
    <Pines x={30} y={467} scale={2.09} color="#082f32" />
    <Pines x={122} y={517} scale={1.25} color="#082f32" />
    <path d="M0 435Q106 434 194 492T320 555H0M800 444Q690 493 596 555H800" fill="#082f32" />
  </svg>;
}

export function Postcard() {
  return <div className="postcard" aria-hidden="true">
    <Landscape postcard />
  </div>;
}
