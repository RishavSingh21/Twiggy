export function suggestions(hour:number){
  if(hour>=5&&hour<11)return ['South Indian breakfast','Light nashta under ₹200','Breakfast in 20 min'];
  if(hour>=11&&hour<16)return ['Spicy lunch under ₹350','Veg thali dikhao','Quick lunch in 30 min'];
  if(hour>=16&&hour<19)return ['Chai ke saath snacks','Something crunchy','Snacks under ₹150'];
  if(hour>=19&&hour<23)return ['Dinner in 30 minutes','Kuch chatpata dikhao','Biryani under ₹400'];
  return ['Late-night snacks','Kuch meetha dikhao','Light meal under ₹250'];
}
