function Serving({name}:{name:string}){
  if(/dosa/i.test(name))return <>
    <ellipse cx="32" cy="36" rx="28" ry="17" fill="#fff9ee"/>
    <ellipse cx="42" cy="43" rx="7" ry="4" fill="#95bd69"/>
    <g transform="rotate(-24 31 30)">
      <path d="M12 21H51A5 9 0 0 1 51 39H12Z" fill="#ffb643"/>
      <ellipse cx="12" cy="30" rx="5" ry="9" fill="#d16b31"/>
      <path d="M20 34H52M24 25h4m5 3h3m4-3h4" stroke="#ac5424"/>
    </g>
  </>;
  if(/rice|biryani|upma/i.test(name))return <>
    <path d="M9 33Q7 22 16 23Q17 13 26 16Q34 7 42 17Q49 15 51 24Q58 25 55 33Z" fill="#fff0bd"/>
    <path d="M20 26l3-3m7 4 3-2m9-3 3 3" stroke="#d45924" strokeWidth="3"/>
    <path d="M32 20Q19 17 20 8Q31 8 32 20Q33 9 43 9Q42 18 32 20" fill="#88bc64"/>
    <path d="M6 32H58Q54 48 41 51V55H23V51Q10 48 6 32Z" fill="#ff6843"/>
    <path d="M13 39H51" stroke="#fff9ee"/>
  </>;
  if(/pizza/i.test(name))return <>
    <path d="M9 19Q32 3 55 19L32 56Z" fill="#ffd363"/>
    <path d="M9 22Q32 8 55 22L58 15Q32-1 6 15Z" fill="#e99342"/>
    <circle cx="24" cy="26" r="5" fill="#fd6542"/>
    <circle cx="36" cy="36" r="5" fill="#fd6542"/>
  </>;
  return <>
    <circle cx="32" cy="14" r="5" fill="#fff9ee"/>
    <path d="M8 43a24 24 0 0 1 48 0" fill="#ff7047"/>
    <path d="M17 34q2-6 9-8" stroke="#fff9ee" strokeWidth="4"/>
    <path d="M4 43H60L53 51H11Z" fill="#fff9ee"/>
  </>;
}

export default function DishArt({name}:{name:string}){
  return <svg aria-hidden="true" width="48" height="48" viewBox="0 0 64 64"
    stroke="#361e25" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round">
    <Serving name={name}/>
  </svg>;
}
