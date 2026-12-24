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
    {[[0, 0], [42, -6], [89, -12]].map(([left, top]) =>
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
      <path fill="#153e41" d={i === 3 ? "M0-8H133V0H0Z" : "M0-8H155V0H0Z"} />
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

function Viaduct() {
  return <>
    {/* Each arch runs between two piers. The darker inner curve gives
        the opening depth. The feet sit on one waterline below the deck. */}
    <path d="M0 311H636V340H0Z" fill="#af6d4c" />
    {[-30, 102, 234, 366, 498].map(x => <g key={x} transform={`translate(${x} 328)`}>
      <path d="M0 0H132V108H116V80a49 54 0 0 0-98 0v28H0Z" fill="#825039" />
      <path d="M0 0H132V108H122V74a56 61 0 0 0-112 0v34H0Z" fill="#d9955f" />
      <path d="M5 74a61 66 0 0 1 122 0" stroke="#edb478" strokeWidth="7" />
      <path d="M60 3H72L70 18H62Z" fill="#f6c489" />
    </g>)}
    {[102, 234, 366, 498].map(x => <g key={x} transform={`translate(${x} 328)`}>
      <path d="M-14 72H14V79H-14ZM-14 103H14V113H-14Z" fill="#aa6545" />
      <path d="M-15 72H15V75H-15ZM-18 108H18V119H-18Z" fill="#e6a36a" />
      <path d="M-18 114H18V119H-18ZM10 108H19V119H10Z" fill="#89513b" />
    </g>)}
    <path d="M0 308H645V323H0Z" fill="#214741" />
    <path d="M0 311H644M0 322H642" stroke="#132f32" strokeWidth="4" />
    <path d="M0 326H640" stroke="#f4b676" strokeWidth="4" />
    <path d="M0 315H650" stroke="#5d715a" strokeWidth="3" strokeDasharray="9 5" />
  </>;
}

function River() {
  return <>
    {/* The water continues under every span and runs off the bottom of
        the frame. Interrupted horizontal bands reflect the evening sky. */}
    <path d="M0 370H800V565H0Z" fill="#8ed2bf" />
    <path d="M0 370H800V405Q581 411 482 406T0 417Z" fill="#b4debd" />
    <path d="M0 391Q213 373 321 388T610 383L800 304Q723 256 650 279T422 324L0 295Z" fill="#589b80" />
    <path d="M0 325Q217 349 308 382Q327 389 354 390Q317 395 204 396L0 411Z
             M800 310Q667 322 567 366Q512 388 420 397Q500 400 594 391L800 410Z" fill="#387e6c" />
    <path d="M800 338Q659 348 598 386Q570 401 522 409Q616 411 800 389Z" fill="#256456" />
    <path d="M377 400Q469 398 555 402L521 408H411Z
             M333 412H537L521 416H363ZM394 422H545L498 427H398Z
             M372 432H534L519 437H404ZM419 442H572L549 446H406Z
             M391 452H539L518 458H367ZM431 465H573L548 469H419Z
             M464 476H548L533 480H447Z" fill="#ffe2a1" />
    <path d="M193 401H275M296 407H328M427 410H495M378 425H451M459 433H538M403 443H468
             M311 458H338M392 461H451M487 474H524M320 485H375M472 502H512M341 525H378"
      stroke="#fff3c8" strokeWidth="3" strokeLinecap="round" />
    {[234, 366, 498].map(x => <g key={x} transform={`translate(${x} 447)`}>
      <path d="M-22-2H23L17 3H-12L-26 6H11L22 10H-14L-9 12H11L4 16H-22L-15 10H-36Z
               M-13 19H16L6 22H-16ZM-23 26H5L-4 28H-19Z" fill="#497e6f" opacity=".74" />
      <path d="M-8 1H16L10 6H-13ZM-12 9H9L3 12H-10Z" fill="#bd9564" />
      <path d="M-35 6H-9M13 4H29" stroke="#ffefbb" strokeWidth="2" />
    </g>)}
  </>;
}

function Boat() {
  return <g transform="translate(410 488)">
    <path d="M-86 3H-20L18 6H-36ZM-48 10H25L1 14H-32ZM-19 17H5L-5 20H-24Z" fill="#529c8c" />
    <path d="M-71 6H-35M17 9H38M-6 14H9" stroke="#fff2bf" strokeWidth="2" strokeLinecap="round" />
    <path d="M-33-6Q-8-1 31-7L20 3H-20Q-27 1-33-6" fill="#153f40" />
    <path d="M-28-4Q-5 0 26-5" stroke="#d47443" strokeWidth="3" />
    <circle cx="-3" cy="-20" r="4" fill="#143e3e" />
    <path d="M-13-5Q-12-17-6-17Q-2-17 1-13L8-11L7-8L-2-10L1-5Z" fill="#194846" />
    <path d="M-6-16L-15-17L-19-14L-8-13Z" fill="#db633d" />
    <path d="M-1-15L22 8" stroke="#163e3e" strokeWidth="2" strokeLinecap="round" />
    <path d="M15 3Q17 0 21 4L26 9L22 12Z" fill="#163e3e" />
  </g>;
}

function Banks() {
  return <>
    {/* Far headlands meet the lake behind the nearer forest. */}
    <path d="M0 301C89 303 106 352 166 387S272 416 296 432Q312 439 324 442Q330 445 316 446
             C264 451 203 443 126 458L0 477Z" fill="#215e55" />
    <Pines x={164} y={393} scale={.37} color="#215e55" />
    <Pines x={202} y={412} scale={.23} color="#215e55" />
    <Pines x={247} y={428} scale={.24} color="#215e55" />
    <path d="M800 267C728 264 683 274 629 301C606 313 590 336 578 367
             S562 404 549 414Q540 420 555 421Q572 424 617 426Q606 435 563 440Q540 443 529 448Q521 452 540 453
             C586 459 659 445 800 461Z" fill="#246454" />
    <Pines x={641} y={309} scale={.42} color="#246454" />
    <Pines x={600} y={366} scale={.42} color="#246454" />
    <Pines x={577} y={409} scale={.34} color="#246454" />
    <path d="M0 437Q168 426 223 442Q241 450 285 451Q249 456 219 466L0 475Z
             M800 425Q711 447 649 446Q590 445 544 455Q584 464 638 464L800 482Z" fill="#519b85" />
    <path d="M0 338Q111 342 164 409C212 466 269 444 298 464Q306 470 284 471Q266 473 239 474
             Q204 475 187 489L0 520Z" fill="#124c48" />
    <Pines x={75} y={416} scale={.95} color="#124c48" />
    <Pines x={125} y={411} scale={.78} color="#124c48" />
    <Pines x={171} y={442} scale={.47} color="#124c48" />
    <Pines x={208} y={452} scale={.3} color="#124c48" />
    <path d="M800 264Q689 291 661 380T568 462Q549 465 544 469Q532 475 554 477Q578 480 603 483
             C650 485 636 511 636 530L800 555Z" fill="#104e4b" />
    <Pines x={750} y={372} scale={1.59} color="#104e4b" />
    <Pines x={688} y={395} scale={.89} color="#104e4b" />
    <Pines x={661} y={439} scale={.73} color="#104e4b" />
    <Pines x={614} y={467} scale={.54} color="#104e4b" />
    <path d="M178 476Q233 472 293 478L255 484L309 488Q256 491 199 508Z
             M611 482Q575 484 548 491Q590 490 599 496L520 508L716 534Z" fill="#4d9c89" />
    <path d="M308 475H337M242 484H280M493 487H537M532 497H560M282 507H320M406 521H454M377 543H434"
      stroke="#c5ebc4" strokeWidth="3" strokeLinecap="round" />
    <Boat />
    {/* Near shorelines taper into rocks instead of cutting across the water. */}
    <path d="M0 381Q98 388 157 462Q193 503 242 509C280 515 284 534 329 562H0Z
             M800 380Q701 400 664 454T573 504Q545 511 530 526T456 564H800Z" fill="#0d4141" />
    <Pines x={46} y={431} scale={1.74} color="#0d4141" />
    <Pines x={144} y={464} scale={.71} color="#0d4141" />
    <Pines x={179} y={497} scale={.48} color="#0d4141" />
    <Pines x={723} y={446} scale={1.31} color="#0d4141" />
    <Pines x={668} y={483} scale={1.01} color="#0d4141" />
    <Pines x={632} y={514} scale={.69} color="#0d4141" />
    <path d="M0 411C91 410 103 477 167 509Q194 522 216 520Q247 516 273 542
             Q303 538 319 561H0ZM800 410Q765 424 704 490Q680 521 611 526
             Q563 528 542 549Q521 546 506 562H800Z" fill="#082f32" />
    <Pines x={28} y={489} scale={1.79} color="#082f32" />
    <Pines x={98} y={503} scale={1.13} color="#082f32" />
    <Pines x={151} y={527} scale={.61} color="#082f32" />
    <Pines x={780} y={504} scale={1.88} color="#082f32" />
    <Pines x={705} y={530} scale={1.08} color="#082f32" />
    <path d="M302 541L311 530L324 532L335 541ZM343 550L349 544L355 545L361 550Z
             M464 544L473 536L486 531L496 536L500 544Z" fill="#205b50" />
    <path d="M298 543H335L327 547H308ZM458 545H498L482 549Z" fill="#519b85" />
    <path d="M302 540L311 530L324 532L316 534ZM467 541L473 536L486 531L490 533Z" fill="#63977c" />
  </>;
}

export default function Landscape({ compact = false }) {
  const viewBox = compact ? '0 142 800 384' : '0 0 800 555';
  // Pivot the compact valley around the rail so the boat and the pier
  // bases stay in frame without changing the proportions of the train.
  const valley = compact ? 'translate(0 308) scale(1 .89) translate(0 -308)' : undefined;
  return <svg className="landscape" viewBox={viewBox} preserveAspectRatio={compact ? 'xMidYMid slice' : 'xMidYMax slice'} fill="none" aria-hidden="true">
    <circle cx="587" cy={compact ? 227 : 171} r={compact ? 66 : 108} fill="#ffb35b" />
    <g transform={compact ? 'translate(0 138) scale(1 .51)' : undefined}>
      <path d="M-20 82H217Q211 60 182 65Q170 42 141 55C118 12 58 26 53 62Q29 51 16 70H-20M656 119H840V59Q755 39 744 89Q725 78 709 103Q681 95 656 119M307 164H489Q469 152 434 151Q415 127 393 148Q371 138 360 153Z" fill="#fff6d9" />
      <g transform={compact ? 'translate(12 23) scale(.83 1)' : undefined} stroke="#215854" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M247 106q17-1 24 10 1-13 16-18m8-24q11-2 16 7 4-10 15-12m-4 48q10-1 17 7 1-9 13-13" />
        {!compact && <path d="M702 42q8 1 12 6 4-7 11-8" />}
      </g>
      <path d="M0 185 84 159 151 188 218 166 298 208 375 193 402 202 481 153 508 162 555 125 608 156 639 144 725 196 800 179V350H0" fill="#e1bb85" />
      <path d="m409 201 71-48 27 10 48-38 48 30-46-13-31 26-13-2-31 12-9-10Z" fill="#ffeabe" />
      <path d="M0 126Q70 91 144 153T302 204Q371 186 433 221T590 219T801 142V365H0" fill="#96b69a" />
      <path d="M0 183Q125 148 213 222T433 267Q467 267 542 243T800 182V355H0Z" fill="#659986" />
    </g>
    <Village x={470} y={248} scale={0.65} />
    <Village x={650} y={207} scale={0.56} />
    <path d="M0 183Q91 168 184 225Q283 278 428 277C460 277 443 252 470 250
             L555 238Q586 235 618 219L649 209L729 198Q768 192 800 188V427H0Z" fill="#337a6d" />
    <path d="M800 238Q691 228 611 260T456 294V346H800Z" fill="#276b5d" />
    <g transform={valley}>
      <River />
    </g>
    <path d="M0 194Q77 170 207 257L325 320 0 401Z" fill="#195c54" />
    <Pines x={126} y={277} scale={.91} color="#195c54" />
    <Pines x={52} y={287} scale={1.2} color="#195c54" />
    <g stroke="#426d60" strokeWidth="2">
      <path d="M86 308V207m-16 7h32m240 94V207m-16 7h32m240 94V207m-16 7h32"/>
      <path d="M-170 214Q-42 237 86 214Q214 237 342 214Q470 237 598 214Q726 237 854 214" strokeWidth="1.6" />
    </g>
    <path d="M278 260L257 242L282 223M269 223H292M267 258H297" stroke="#254d49" strokeWidth="3" strokeLinejoin="round" />
    <Train />
    <g transform={valley}>
      <Viaduct />
      <Banks />
    </g>
  </svg>;
}

export function Postcard() {
  return <div className="postcard" aria-hidden="true">
    <Landscape />
  </div>;
}
