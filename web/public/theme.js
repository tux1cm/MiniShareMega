// Non-sensitive preference only. Apply before styles paint to avoid theme flashes.
(()=>{
  const query=window.matchMedia('(prefers-color-scheme: dark)');
  let choice='system';
  try{const saved=localStorage.getItem('minishare.theme');if(['system','light','dark'].includes(saved))choice=saved;}catch{}
  const apply=()=>{
    const effective=choice==='system'?(query.matches?'dark':'light'):choice;
    document.documentElement.dataset.theme=effective;
    document.documentElement.style.colorScheme=effective;
  };
  window.MiniShareTheme={get choice(){return choice;},set(value){
    if(!['system','light','dark'].includes(value))return;
    choice=value;try{localStorage.setItem('minishare.theme',choice);}catch{}
    apply();
  }};
  if(query.addEventListener)query.addEventListener('change',()=>{if(choice==='system')apply();});
  else if(query.addListener)query.addListener(()=>{if(choice==='system')apply();});
  apply();
})();
