import '@fontsource-variable/dm-sans/index.css';
import '@fontsource-variable/fraunces/index.css';
import './style.css';
export const metadata={title:'Twiggy · Genie'};
export default function Layout({children}:{children:React.ReactNode}){
  return <html lang="en" suppressHydrationWarning><body><script dangerouslySetInnerHTML={{__html:"try{document.documentElement.dataset.theme=localStorage.theme||(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light')}catch{}"}}/>{children}</body></html>;
}
