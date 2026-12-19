"use strict";
let matchSnapshot=null, matchGeneration=0, matching=false;
function clearGroundSuggestions(){
  $("floor-results").replaceChildren();$("floor-progress").textContent="";
  groundSuggestions=null;matchSnapshot=null;matchGeneration++;
  $("match-list").replaceChildren();
  $("match-details").hidden=true;
  $("match-details").open=false;
  $("match-apply").disabled=true;
  $("match-status").textContent=cameras.length>1 ? "可直接生成预览，也可圈选指定地面后再找。":"跨镜预览需要至少两路相机。";
  paintMatchReference();
}
function matchReferenceCamera(){return cameras.find(c=>c.id===$("match-reference").value);}
function paintMatchSupport(ctx, side, view, width, height){
  const hull=groundSuggestions?.local_support?.hulls?.[side];
  if(!hull)return;
  ctx.beginPath();
  hull.forEach((p,i)=>{
    const [x,y]=imageToCanvas(p,view,width,height);
    i ? ctx.lineTo(x,y) : ctx.moveTo(x,y);
  });
  ctx.closePath();
  ctx.fillStyle="rgba(255,173,29,.28)";ctx.fill();
  ctx.strokeStyle="#ffb51b";ctx.lineWidth=3;ctx.stroke();
}
function paintMatchReference(){
  const camera=matchReferenceCamera(),canvas=$("match-reference-canvas");
  if(!camera || !canvas)return;
  const view=viewRect(camera.width,camera.height,analysisViewSide(camera));
  const video=$("match-video"),stage=canvas.parentElement;
  stage.style.aspectRatio=view.width+" / "+view.height;
  const width=canvas.clientWidth,height=canvas.clientHeight;if(!width||!height)return;
  canvas.width=width*devicePixelRatio;canvas.height=height*devicePixelRatio;
  const ctx=canvas.getContext("2d");ctx.scale(devicePixelRatio,devicePixelRatio);
  video.style.width=(100*camera.width/view.width)+"%";video.style.height="100%";
  video.style.left=(-100*view.x/view.width)+"%";video.style.objectFit="fill";
  const points=byCamera.get(camera.id)?.coverage_polygon||[];
  if(points.length>1){ctx.beginPath();points.forEach((p,i)=>{const [x,y]=imageToCanvas(p,view,width,height);i?ctx.lineTo(x,y):ctx.moveTo(x,y);});
    ctx.closePath();ctx.strokeStyle="#49aaff";ctx.lineWidth=2;ctx.stroke();}
  if(groundSuggestions?.reference===camera.id)paintMatchSupport(ctx, "reference", view, width, height);
  if(groundSuggestions && groundSuggestions.reference===camera.id &&
     groundSuggestions.alignment_preview?.status==="preview") {
    const outline=groundSuggestions.alignment_preview.target_in_reference;
    ctx.beginPath();outline.forEach((p,i)=>{const [x,y]=imageToCanvas(p,view,width,height);i?ctx.lineTo(x,y):ctx.moveTo(x,y);});
    ctx.closePath();ctx.strokeStyle="#ffb51b";ctx.lineWidth=3;ctx.stroke();
  }
  if(groundSuggestions && groundSuggestions.reference===camera.id && $("match-details").open)
    groundSuggestions.matches.forEach((pair,i)=>{const [x,y]=imageToCanvas(pair.reference,view,width,height);
      ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fillStyle="#c34276";ctx.fill();
      ctx.fillStyle="#fff";ctx.font="bold 12px system-ui";ctx.fillText(String(i+1),x+10,y-7);});
}
function changeMatchReference(){
  clearGroundSuggestions();
  const camera=matchReferenceCamera();if(!camera)return;
  $("match-video").src="/video/"+encodeURIComponent(camera.id)+"?v="+encodeURIComponent(camera.video_revision);
  paintMatchReference();paint();
}
function setupGroundMatching(){
  const select=$("match-reference");select.replaceChildren();
  cameras.forEach(c=>{const option=document.createElement("option");option.value=c.id;option.textContent=c.id;select.append(option);});
  if(current && cameras.length>1)select.value=cameras.find(c=>c.id!==current.id)?.id||current.id;
  select.disabled=cameras.length<2;
  select.onchange=changeMatchReference;
  $("match-video").onloadedmetadata=()=>{seekMatchReference();paintMatchReference();};
  $("match-reference-time").oninput=()=>{clearGroundSuggestions();seekMatchReference();paint();};
  window.addEventListener("resize",paintMatchReference);
  $("match-details").ontoggle=()=>{paint();paintMatchReference();};
  updateMatchButtons();
  changeMatchReference();
}
function seekMatchReference(){
  const seconds=Number($("match-reference-time").value),video=$("match-video");
  if(Number.isFinite(seconds)&&seconds>=0&&Number.isFinite(video.duration))
    video.currentTime=Math.min(seconds,Math.max(0,video.duration-.001));
}
function updateMatchButtons(){
  $("floor-scan").disabled=matching || cameras.length<2 || !current || !data()?.coverage_polygon || Boolean(coverage||rectangle);
  for(const id of ["match-auto","match-find"])$(id).disabled=matching || cameras.length<2;
}
function frameNear(seconds, camera, video){
  const frames=camera.frames || Math.round(video.duration*camera.fps);
  if(!Number.isFinite(seconds)||seconds<0||!Number.isFinite(frames)||frames<1||seconds>video.duration)
    throw Error("请选择视频时长内的时间。");
  return Math.min(frames-1,Math.floor(seconds*camera.fps+1e-6));
}
function matchingInputs(mode){
  const ref=matchReferenceCamera(),target=current;
  if(!ref||!target||ref.id===target.id)throw Error("请选择与当前相机不同的参考相机。");
  const refVideo=$("match-video"),targetVideo=$("video");
  if(!refVideo.videoWidth||!targetVideo.videoWidth)throw Error("请等两路视频加载后再预览。");
  const refTime=$("match-reference-time"),targetTime=$("time");
  if(!refTime.value.trim())throw Error("请填写参考视频时间。");
  const payload={mode,reference:ref.id,target:target.id,
    reference_frame:frameNear(Number(refTime.value),ref,refVideo),
    target_frame:frameNear(Number(targetTime.value),target,targetVideo)};
  if(mode==="search_preview")return payload;

  const reference=byCamera.get(ref.id),targetData=byCamera.get(target.id);
  if(!reference?.coverage_polygon||!targetData?.coverage_polygon)
    throw Error("请先分别圈出两路画面中的地面区域。");
  if(coverage||rectangle||coverageDrafts.get(ref.id)||drafts.get(ref.id))
    throw Error("请先完成或取消两路正在绘制的区域。");
  if(reference.image_points.length>0&&reference.image_points.length<4)
    throw Error("参考相机已有对应点不足四个，请补全或移除后再寻找。");
  return {...payload,reference_polygon:reference.coverage_polygon,target_polygon:targetData.coverage_polygon,
    reference_points:reference.image_points,plane_points:reference.plane_points,
    coordinate_system:reference.coordinate_system||null};
}
function matchSupportText(result){
  const support=result.local_support;
  if(result.status!=="candidates")return "暂未找到可靠的共同特征。试试更清楚的帧，或换一对拍到同一块地面的相机。";
  if(support.status==="insufficient_spread")return "找到了匹配点，但分布太集中，无法给出区域预览。可圈选两路都看得见的地面帮助匹配。";
  const format=value=>new Intl.NumberFormat("zh-CN",{style:"percent",maximumFractionDigits:1}).format(value);
  const {reference,target}=support.search_area_fractions;
  const label=support.status==="local_support"?"仅有局部匹配支撑。":"找到分布较广的共同特征。";
  return label+" 橙色区域占搜索范围的 "+format(reference)+"（参考）和 "+format(target)+"（当前）。请核对两侧是否为同一块地面。";
}
function showMatchList(result, allowSelection){
  const list=$("match-list");
  $("match-details").hidden=false;
  result.matches.forEach((pair,i)=>{
    const label=document.createElement(allowSelection?"label":"div");
    if(allowSelection){
      const input=document.createElement("input");
      input.type="checkbox";input.value=String(i);
      input.onchange=()=>{$("match-apply").disabled=list.querySelectorAll("input:checked").length<4;};
      label.append(input);
    }
    label.append(document.createTextNode(" "+(i+1)+" · 参考 ("+pair.reference.map(x=>x.toFixed(0)).join(", ")+") → 当前 ("+pair.target.map(x=>x.toFixed(0)).join(", ")+")"));
    list.append(label);
  });
}
async function runGroundMatch(mode){
  clearGroundSuggestions();
  const generation=matchGeneration;
  const auto=mode==="search_preview";
  try{
    const snapshot=JSON.stringify(matchingInputs(mode));
    if(auto){
      $("view-side").value=analysisViewSide(current);
      updateView();
    }
    paint();
    matching=true;
    updateMatchButtons();
    $("match-status").textContent="正在比较两路画面…";
    const response=await fetch("/ground-match",{method:"POST",headers:{"Content-Type":"application/json"},body:snapshot});
    if(generation!==matchGeneration)return;
    if(!response.ok)throw Error(response.status===429?"另一次匹配正在运行，请稍后重试。":"匹配服务未能读取这两帧，请检查视频和时间。");
    const result=await response.json();
    if(generation!==matchGeneration)return;
    if(JSON.stringify(matchingInputs(mode))!==snapshot)throw Error("相机、时间或标注已变化，请重新生成预览。");
    if(auto)$("match-status").textContent=matchSupportText(result);
    else if(result.status!=="candidates"){
      const counts="区域内特征 "+result.reference_features+" / "+result.target_features+"，初始匹配 "+(result.tentative_matches||0)+"，几何内点 "+(result.inliers||0)+"。";
      const fallback=result.fallback_status==="model_not_installed"?"增强匹配模型尚未安装。":"";
      $("match-status").textContent="圈选区域内暂未找到足够的候选。"+counts+fallback+"可调整地面范围或换一帧重试。";
    }
    if(result.status!=="candidates")return;
    groundSuggestions=result;
    if(!auto){
      matchSnapshot=snapshot;
      const preview=result.alignment_preview?.status==="preview"?"橙线是区域对齐预览。":"匹配点覆盖不足，未显示完整区域轮廓。";
      $("match-status").textContent=preview+" 找到 "+result.matches.length+" 对候选。请展开核对同一地面上的点。";
    }
    showMatchList(result,!auto);
    paint();paintMatchReference();
  }catch(error){
    if(generation===matchGeneration)$("match-status").textContent=error.message||"匹配失败。";
  }finally{
    matching=false;
    updateMatchButtons();
  }
}
$("match-auto").onclick=()=>runGroundMatch("search_preview");
$("match-find").onclick=()=>runGroundMatch("manual_regions");
$("match-apply").onclick=()=>{
  try{
    if(!groundSuggestions||groundSuggestions.mode!=="manual_regions"||JSON.stringify(matchingInputs("manual_regions"))!==matchSnapshot)throw Error("相机、时间或标注已变化，请重新寻找。");
    const indexes=Array.from($("match-list").querySelectorAll("input:checked"),x=>Number(x.value));
    if(indexes.length<4)throw Error("请至少选择四对可信地面候选。");
    if(data().image_points.length && !confirm("当前相机已有对应点。应用候选会替换这些对应点，保留地面区域。继续吗？"))return;
    const chosen=indexes.map(i=>groundSuggestions.matches[i]);
    function hasSpread(points){
      let area=0;
      for(let i=0;i<points.length;i++)for(let j=i+1;j<points.length;j++)for(let k=j+1;k<points.length;k++){
        const [a,b,c]=[points[i],points[j],points[k]];
        area=Math.max(area,Math.abs((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])));
      }
      return area>1e-6;
    }
    if(!hasSpread(chosen.map(p=>p.target))||!hasSpread(chosen.map(p=>p.plane)))
      throw Error("所选点过于重合或共线，请选择分散的地面点。");
    const targetData=data(),refData=byCamera.get(groundSuggestions.reference);
    if(groundSuggestions.reference_seed && !refData.image_points.length){
      refData.image_points=groundSuggestions.reference_seed.image_points;
      refData.plane_points=groundSuggestions.reference_seed.plane_points;
      refData.coordinate_system={kind:"reference_image_pixels",reference_camera:groundSuggestions.reference};
    }
    targetData.coordinate_system=refData.coordinate_system||{kind:"user_supplied"};
    targetData.image_points=chosen.map(p=>p.target);
    targetData.plane_points=chosen.map(p=>p.plane);
    saveDraft();clearGroundSuggestions();render();
    $("match-status").textContent="已应用 "+chosen.length+" 对候选，请用独立地面点检查，确认后导出整组。";
  }catch(error){$("match-status").textContent=error.message;}
};

$("floor-scan").onclick=async()=>{
  clearGroundSuggestions();
  const generation=matchGeneration, anchor=current, seconds=Number($("time").value);
  const others=cameras.filter(c=>c.id!==anchor.id);
  $("view-side").value=analysisViewSide(anchor);updateView();
  matching=true;
  updateMatchButtons();
  try{
    const frame=frameNear(seconds,anchor,$("video"));
    for(const camera of others){
      if(generation!==matchGeneration)return;
      const time=seconds+(anchor.offset_seconds||0)-(camera.offset_seconds||0);
      const row=document.createElement("p");
      $("floor-results").append(row);
      row.textContent=camera.id+" · 正在搜索…";
      try{
        if(time<0 || time>=camera.duration_seconds)throw Error("当前时刻超出这路录像");
        const payload={mode:"confirmed_floor",reference:anchor.id,target:camera.id,
          reference_polygon:data().coverage_polygon,reference_frame:frame,
          target_frame:Math.floor(time*camera.fps+1e-6)};
        const response=await fetch("/ground-match",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
        if(!response.ok)throw Error("读取或匹配失败");
        const result=await response.json();
        if(generation!==matchGeneration)return;
        row.textContent=camera.id+" · ";
        if(!result.local_support.hulls){row.append("重叠证据不足");continue;}
        const button=document.createElement("button");
        button.textContent="查看局部重叠（"+result.matches.length+" 对）";
        button.onclick=()=>{
          $("match-reference").value=camera.id;
          $("match-reference-time").value=time;
          $("match-video").src="/video/"+encodeURIComponent(camera.id)+"?v="+encodeURIComponent(camera.video_revision);
          const hulls=result.local_support.hulls;
          groundSuggestions={reference:camera.id,target:anchor.id,matches:result.matches.map(p=>({reference:p.target,target:p.reference})),
            local_support:{hulls:{reference:hulls.target,target:hulls.reference}}};
          $("match-list").replaceChildren();showMatchList(groundSuggestions,false);
          $("match-status").textContent="橙色为这对机位的局部匹配范围，请核对是否落在同一块地面。";
          paint();paintMatchReference();
        };
        row.append(button);
        if(!groundSuggestions)button.click();
      }catch(error){row.textContent=camera.id+" · "+error.message;}
    }
    if(generation===matchGeneration)$("floor-progress").textContent="其他机位搜索完毕。";
  }catch(error){$("floor-progress").textContent=error.message;}
  finally{matching=false;updateMatchButtons();}
};
