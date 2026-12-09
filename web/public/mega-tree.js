// MEGA can return only system roots for the legacy {a:"f",c:1} call used by
// MEGAJS 1.3.10. Fetch child nodes explicitly using the webclient's tree API.
// This reads metadata directly from MEGA into RAM; it does not import a catalog,
// create public links, or pass file bytes/grants through the backend.
export async function loadDriveTree(storage){
  if(!storage.root)throw new Error('MEGA_DRIVE_UNAVAILABLE');
  const pending=[storage.root.nodeId],visited=new Set();
  while(pending.length){
    const handles=[...new Set(pending.splice(0,64))].filter(handle=>!visited.has(handle));
    if(!handles.length)continue;
    for(const handle of handles)visited.add(handle);
    if(visited.size>50000)throw new Error('MEGA_TREE_TOO_LARGE');
    const response=await storage.api.request({a:'f',r:1,inc:1,n:handles});
    if(!Array.isArray(response?.f))throw new Error('MEGA_TREE_UNAVAILABLE');
    const records=[...response.f,...(Array.isArray(response.f2)?response.f2:[])];
    if(Object.keys(storage.files).length+records.length>200000)throw new Error('MEGA_TREE_TOO_LARGE');
    for(const record of records)storage._importFile({...record});
    // The API does not guarantee parent-before-child order. MEGAJS only links
    // parents during first import, so finish links after every node is present.
    for(const record of records){
      const node=storage.files[record.h],parent=storage.files[record.p];
      if(node&&parent&&node!==parent){
        if(node.parent&&node.parent!==parent&&node.parent.children)
          node.parent.children=node.parent.children.filter(child=>child.nodeId!==node.nodeId);
        node.parent=parent;parent.children??=[];
        if(!parent.children.some(child=>child.nodeId===node.nodeId))parent.children.push(node);
      }
      if(record.t===1&&!visited.has(record.h))pending.push(record.h);
    }
    // Legacy servers may omit existing nodes in an incremental response.
    for(const handle of handles){
      for(const child of storage.files[handle]?.children||[]){
        if(child.directory&&!visited.has(child.nodeId))pending.push(child.nodeId);
      }
    }
  }
}
