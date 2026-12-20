import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";
import { FilesetResolver, PoseLandmarker, HandLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/+esm";

const $=id=>document.getElementById(id);
const canvas=$("avatarCanvas"), video=$("camera"), stage=$("stage");
let renderer,scene,camera,vrm,stream,poseTask,handTask,raf=0,recorder,chunks=[],recordedBlob=null;
let bgObject=null,musicUrl=null,musicAudio=null,micStream=null,audioCtx=null,mixDest=null,micEnabled=false;
let lastPose=null,lastHands=null,recording=false;
function status(s){$("status").textContent=s}
function init3D(){
 renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true});
 renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setSize(stage.clientWidth,stage.clientHeight,false);
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 scene=new THREE.Scene();scene.background=null;
 camera=new THREE.PerspectiveCamera(30,stage.clientWidth/stage.clientHeight,.1,100);camera.position.set(0,1.35,4.6);
 scene.add(new THREE.HemisphereLight(0xffffff,0x665577,2));
 const key=new THREE.DirectionalLight(0xffffff,2.3);key.position.set(1,3,4);scene.add(key);
 const floor=new THREE.Mesh(new THREE.CircleGeometry(1.2,48),new THREE.MeshBasicMaterial({color:0x9b84ff,transparent:true,opacity:.10}));floor.rotation.x=-Math.PI/2;floor.position.y=-1.15;scene.add(floor);
 const grid=new THREE.GridHelper(5,20,0x675a9e,0x37344e);grid.position.y=-1.14;scene.add(grid);
 const placeholder=new THREE.Group();placeholder.name="placeholder";
 const body=new THREE.Mesh(new THREE.CapsuleGeometry(.32,.8,6,12),new THREE.MeshStandardMaterial({color:0x9c83ff,roughness:.55}));body.position.y=-.1;placeholder.add(body);
 const head=new THREE.Mesh(new THREE.SphereGeometry(.28,24,18),new THREE.MeshStandardMaterial({color:0xffd5cb}));head.position.y=.68;placeholder.add(head);
 scene.add(placeholder);vrm={scene:placeholder,isPlaceholder:true};
 render();
 window.addEventListener("resize",()=>{if(!renderer)return;renderer.setSize(stage.clientWidth,stage.clientHeight,false);camera.aspect=stage.clientWidth/stage.clientHeight;camera.updateProjectionMatrix()});
}
function render(){renderer.render(scene,camera);requestAnimationFrame(render)}
init3D();

$("vrmFile").addEventListener("change",async e=>{
 const f=e.target.files[0];if(!f)return;
 try{
  status("Loading avatar…");const url=URL.createObjectURL(f),loader=new GLTFLoader();loader.register(p=>new VRMLoaderPlugin(p));
  const gltf=await loader.loadAsync(url);const next=gltf.userData.vrm;if(!next)throw new Error("This file is not a supported VRM avatar.");
  VRMUtils.removeUnnecessaryVertices(gltf.scene);VRMUtils.combineSkeletons(gltf.scene);VRMUtils.combineMorphs(gltf.scene);
  scene.remove(vrm.scene);vrm=next;scene.add(vrm.scene);vrm.scene.rotation.y=Math.PI;vrm.scene.position.y=-1.05;vrm.scene.scale.setScalar(Number($("scale").value));
  URL.revokeObjectURL(url);status("Avatar loaded. Start the camera to animate it.");
 }catch(err){status("Avatar load failed: "+err.message)}
});
$("scale").oninput=()=>{if(vrm&&!vrm.isPlaceholder)vrm.scene.scale.setScalar(Number($("scale").value))};
$("preview").onchange=()=>video.style.display=$("preview").value==="hide"?"none":"block";

async function initTrackers(){
 const vision=await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm");
 const lite=$("quality").value==="lite";
 poseTask=await PoseLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:lite?
 "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task":
 "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",delegate:"GPU"},runningMode:"VIDEO",numPoses:1});
 handTask=await HandLandmarker.createFromOptions(vision,{baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",delegate:"GPU"},runningMode:"VIDEO",numHands:2});
}
$("startBtn").onclick=async()=>{
 try{
  status("Requesting camera permission…");stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"user"},width:{ideal:1280},height:{ideal:720},frameRate:{ideal:30,max:30}},audio:false});
  video.srcObject=stream;await video.play();status("Loading on-device tracking models (first launch needs internet)…");await initTrackers();
  $("startBtn").disabled=true;$("stopBtn").disabled=false;$("recordBtn").disabled=false;$("liveState").textContent="LIVE";
  $("trackingState").textContent="Tracking active";loop();status("Tracking is running. Keep your full body and hands inside the camera frame.");
 }catch(err){status("Could not start: "+err.message+". Open this app from HTTPS and allow camera permission.")}
};
$("stopBtn").onclick=()=>{cancelAnimationFrame(raf);stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;poseTask?.close();handTask?.close();poseTask=handTask=null;$("startBtn").disabled=false;$("stopBtn").disabled=true;$("recordBtn").disabled=true;$("liveState").textContent="OFFLINE";$("trackingState").textContent="Camera stopped";status("Camera stopped.")};

const boneNames={hips:"hips",spine:"spine",chest:"chest",neck:"neck",head:"head",leftUpperArm:"leftUpperArm",leftLowerArm:"leftLowerArm",rightUpperArm:"rightUpperArm",rightLowerArm:"rightLowerArm",leftUpperLeg:"leftUpperLeg",leftLowerLeg:"leftLowerLeg",rightUpperLeg:"rightUpperLeg",rightLowerLeg:"rightLowerLeg"};
function getLm(p,i){return p?.[i]}
function angle(a,b){return Math.atan2(b.y-a.y,b.x-a.x)}
function applyPose(p){
 if(!p||!vrm||vrm.isPlaceholder)return;
 const h=vrm.humanoid;
 const get=(n)=>h.getNormalizedBoneNode(n);
 const setRot=(n,x,y,z)=>{
  const b=get(n);if(!b)return;
  const target=new THREE.Euler(x,y,z);
  b.rotation.x=THREE.MathUtils.damp(b.rotation.x,target.x,12,1/30);
  b.rotation.y=THREE.MathUtils.damp(b.rotation.y,target.y,12,1/30);
  b.rotation.z=THREE.MathUtils.damp(b.rotation.z,target.z,12,1/30);
 };
 const L=i=>p[i];
 const shoulderL=L(11),shoulderR=L(12),elbowL=L(13),elbowR=L(14),wristL=L(15),wristR=L(16);
 const hipL=L(23),hipR=L(24),kneeL=L(25),kneeR=L(26),ankleL=L(27),ankleR=L(28),nose=L(0);
 if(shoulderL&&shoulderR){
  const torso=angle(shoulderL,shoulderR)-Math.PI;
  setRot("chest",0,0,THREE.MathUtils.clamp(torso,-.7,.7));
 }
 if(shoulderL&&elbowL&&wristL){
  const a=angle(shoulderL,elbowL),b=angle(elbowL,wristL);
  setRot("leftUpperArm",0,0,THREE.MathUtils.clamp(a+Math.PI/2,-2,2));
  setRot("leftLowerArm",0,0,THREE.MathUtils.clamp(b-a,-2.5,2.5));
 }
 if(shoulderR&&elbowR&&wristR){
  const a=angle(shoulderR,elbowR),b=angle(elbowR,wristR);
  setRot("rightUpperArm",0,0,THREE.MathUtils.clamp(a-Math.PI/2,-2,2));
  setRot("rightLowerArm",0,0,THREE.MathUtils.clamp(b-a,-2.5,2.5));
 }
 if(hipL&&kneeL&&ankleL){const a=angle(hipL,kneeL),b=angle(kneeL,ankleL);setRot("leftUpperLeg",0,0,THREE.MathUtils.clamp(a+Math.PI/2,-1.5,1.5));setRot("leftLowerLeg",0,0,THREE.MathUtils.clamp(b-a,-2,2))}
 if(hipR&&kneeR&&ankleR){const a=angle(hipR,kneeR),b=angle(kneeR,ankleR);setRot("rightUpperLeg",0,0,THREE.MathUtils.clamp(a-Math.PI/2,-1.5,1.5));setRot("rightLowerLeg",0,0,THREE.MathUtils.clamp(b-a,-2,2))}
 if(nose&&shoulderL&&shoulderR){const mid=(shoulderL.x+shoulderR.x)/2;setRot("head",0,THREE.MathUtils.clamp((nose.x-mid)*2,-.5,.5),0)}
}
function applyHands(hands){
 if(!hands||!vrm||vrm.isPlaceholder)return;
 // Landmark-driven finger curl approximation for VRM finger bones.
 const h=vrm.humanoid;
 const fingers=[["Thumb","THUMB"],["Index","INDEX"],["Middle","MIDDLE"],["Ring","RING"],["Little","LITTLE"]];
 hands.forEach((hand,idx)=>{
  const side=idx===0?"left":"right";
  fingers.forEach(([name])=>{
   const tip=hand[name==="Thumb"?4:name==="Index"?8:name==="Middle"?12:name==="Ring"?16:20];
   const pip=hand[name==="Thumb"?3:name==="Index"?6:name==="Middle"?10:name==="Ring"?14:18];
   if(!tip||!pip)return;
   const curl=THREE.MathUtils.clamp(Math.abs(tip.y-pip.y)*9,.05,1.2);
   ["Proximal","Intermediate","Distal"].forEach((part,j)=>{
    const bone=h.getNormalizedBoneNode(side+name+part);if(bone)bone.rotation.x=(side==="left"?-1:1)*curl*(j===0?.8:j===1?.65:.4);
   });
  });
 });
}
let lastT=0;
function loop(){
 raf=requestAnimationFrame(loop);if(video.readyState<2)return;
 const now=performance.now();if(now-lastT<($("quality").value==="lite"?90:50))return;lastT=now;
 try{
  const p=poseTask.detectForVideo(video,now),h=handTask.detectForVideo(video,now);
  lastPose=p.landmarks?.[0]||null;lastHands=h.landmarks||null;
  applyPose(lastPose);applyHands(lastHands);
  const visible=lastPose?lastPose.filter(pt=>(pt.visibility??1)>.55).length:0;
  const bodyQuality=visible>=25?"good":visible>=15?"partial":"move back / improve light";
  $("trackInfo").textContent=`Body: ${lastPose?"detected":"not visible"} (${bodyQuality}) · Hands: ${lastHands?.length||0} detected`;
  $("trackingState").textContent=lastPose?"BODY TRACKING · "+bodyQuality.toUpperCase():"SHOW FULL BODY TO CAMERA";
 }catch(e){}
}
$("bgFile").onchange=e=>{
 const f=e.target.files[0];if(!f)return;const url=URL.createObjectURL(f);
 if(f.type.startsWith("video/")){if(bgObject)bgObject.remove();bgObject=document.createElement("video");bgObject.src=url;bgObject.loop=true;bgObject.muted=true;bgObject.autoplay=true;bgObject.playsInline=true;bgObject.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0";stage.prepend(bgObject);canvas.style.zIndex=1}
 else{stage.style.backgroundImage=`url("${url}")`;stage.style.backgroundSize="cover";stage.style.backgroundPosition="center"}
};
$("musicFile").onchange=e=>{const f=e.target.files[0];if(!f)return;musicUrl=URL.createObjectURL(f);if(musicAudio)musicAudio.pause();musicAudio=new Audio(musicUrl);musicAudio.loop=true;musicAudio.crossOrigin="anonymous";status("Music loaded. Tap Play music.")};
$("musicToggle").onclick=async()=>{if(!musicAudio){status("Choose a music file first.");return}if(musicAudio.paused){await musicAudio.play();$("musicToggle").textContent="Pause music"}else{musicAudio.pause();$("musicToggle").textContent="Play music"}};
$("micToggle").onclick=async()=>{
 if(!micEnabled){try{micStream=await navigator.mediaDevices.getUserMedia({audio:true});micEnabled=true;$("micToggle").textContent="Mic: ON"}catch(e){status("Microphone permission was not granted.")}}
 else{micStream?.getTracks().forEach(t=>t.stop());micEnabled=false;$("micToggle").textContent="Mic: OFF"}
};
async function prepareAudio(){
 audioCtx=new AudioContext();mixDest=audioCtx.createMediaStreamDestination();
 if(micStream){audioCtx.createMediaStreamSource(micStream).connect(mixDest)}
 if(musicAudio){const src=audioCtx.createMediaElementSource(musicAudio);src.connect(audioCtx.destination);src.connect(mixDest)}
}
$("recordBtn").onclick=async()=>{
 if(recording){recorder.stop();recording=false;$("recordBtn").textContent="● Record";return}
 try{
  await prepareAudio();const videoStream=canvas.captureStream(30),tracks=[...videoStream.getVideoTracks(),...mixDest.stream.getAudioTracks()];
  const combined=new MediaStream(tracks);const mime=MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")?"video/webm;codecs=vp9,opus":"video/webm";
  chunks=[];recorder=new MediaRecorder(combined,{mimeType:mime,videoBitsPerSecond:5000000});
  recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
  recorder.onstop=()=>{recordedBlob=new Blob(chunks,{type:"video/webm"});$("saveBtn").disabled=false;status("Recording ready. Tap Save video to download your WebM clip. You can convert it to MP4 in CapCut.");audioCtx?.close()};
  recorder.start(1000);recording=true;$("recordBtn").textContent="■ Stop recording";$("saveBtn").disabled=true;status("Recording avatar + selected audio…");
 }catch(e){status("Recording could not start: "+e.message)}
};
$("saveBtn").onclick=()=>{if(!recordedBlob)return;const a=document.createElement("a");a.href=URL.createObjectURL(recordedBlob);a.download="vtuber-performance.webm";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)};
if("serviceWorker" in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{});
