import {notFound,redirect} from 'next/navigation';
import {cookies} from 'next/headers';
import App from '../ui';
export default async function Page({params}:{params:Promise<{screen:string}>}){
  const {screen}=await params;
  if(!['login','signup','profile','chat'].includes(screen))notFound();
  if(['chat','profile'].includes(screen)&&!(await cookies()).has('twiggy'))redirect('/login');
  return <App screen={screen}/>;
}
