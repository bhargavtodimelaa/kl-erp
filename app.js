/* KL ERP - app.js (split from index.html; original logic unchanged, calculators appended near the end) */
    const API_BASE="https://kl-erp.bhargavtodimela4.workers.dev";
    const AY_OPTIONS=[["32","2027-2028"],["29","2026-2027"],["19","2025-2026"],["16","2024-2025"],["15","2023-2024"],["14","2022-2023"],["13","2021-2022"],["10","2020-2021"]];
    const SEM_FULL=[["1","Odd Sem"],["2","Even Sem"],["3","Summer Term"],["4","Term3"]];
    const SAVED_LOGIN_KEY="kl_erp_saved_login";
    const MAX_FRESH_PER_MIN=5,FRESH_WINDOW_MS=60000,FRESH_STORAGE_KEY="kl_erp_fresh_timestamps";
    let loginMeta=null,currentHandoutData=null,selectedCos=new Set(),latestAttendanceData=null,latestConsolidatedSubjects=[],latestInternalsData=null,internalsCalcGeneration=0,activeGlobalRequests=0;
    const prefetchCache=new Map(),inflightRequests=new Map(),requestVersions=new Map();
    let memoryFreshTimestamps=[],sessionGeneration=0,captchaAutoSubmitPending=false,loginSubmitInFlight=false,captchaNotRequired=false,autoSubmitSuppressed=false,manualLogoutRequiresAction=false,loginFailureCount=0;

    const apiUrl=p=>API_BASE+p;
    const storageGet=(key,fallback=null)=>{try{const value=localStorage.getItem(key);return value===null?fallback:value;}catch{return fallback;}};
    const storageSet=(key,value)=>{try{localStorage.setItem(key,value);return true;}catch{return false;}};
    const storageRemove=key=>{try{localStorage.removeItem(key);return true;}catch{return false;}};
    const getCookies=()=>storageGet("kl_erp_cookies","")||"";
    const setCookies=c=>{if(c)storageSet("kl_erp_cookies",c);};
    const sleep=ms=>new Promise(r=>setTimeout(r,ms));
    const escAttr=s=>String(s??"").replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/'/g,"&#39;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    const escJs=s=>String(s??"").replace(/\\/g,"\\\\").replace(/&/g,"&amp;").replace(/'/g,"\\'").replace(/"/g,"&quot;").replace(/\r/g,"\\r").replace(/\n/g,"\\n").replace(/</g,"&lt;").replace(/>/g,"&gt;");

    function getDefaultAyCode(){const n=new Date(),y=n.getFullYear(),s=n.getMonth()+1>=6?y:y-1,f=AY_OPTIONS.find(([,x])=>x===`${s}-${s+1}`);return f?f[0]:"29";}
    function beginGlobalProgress(slow=false){activeGlobalRequests++;const b=document.getElementById("globalLinearProgress");if(b){b.classList.add("active");if(slow)b.classList.add("slow");}}
    function endGlobalProgress(){activeGlobalRequests=Math.max(0,activeGlobalRequests-1);if(activeGlobalRequests===0){const b=document.getElementById("globalLinearProgress");if(b)b.classList.remove("active","slow");}}

    function getFreshTimestamps(){
      const now=Date.now();
      try{
        const parsed=JSON.parse(localStorage.getItem(FRESH_STORAGE_KEY)||"[]");
        if(Array.isArray(parsed))memoryFreshTimestamps=parsed.filter(t=>typeof t==="number"&&now-t<FRESH_WINDOW_MS);
      }catch{memoryFreshTimestamps=memoryFreshTimestamps.filter(t=>now-t<FRESH_WINDOW_MS);}
      return memoryFreshTimestamps.slice();
    }
    function consumeFreshQuota(){
      const now=Date.now(),timestamps=getFreshTimestamps();
      if(timestamps.length>=MAX_FRESH_PER_MIN){const oldest=Math.min(...timestamps);return{allowed:false,waitSec:Math.max(1,Math.ceil((FRESH_WINDOW_MS-(now-oldest))/1000))};}
      timestamps.push(now);memoryFreshTimestamps=timestamps;storageSet(FRESH_STORAGE_KEY,JSON.stringify(timestamps));
      return{allowed:true,remaining:MAX_FRESH_PER_MIN-timestamps.length};
    }
    function showToast(msg,warn=false){const t=document.getElementById("toast");t.innerHTML=`<span class="material-symbols-rounded" style="font-size:18px;">${warn?"warning":"check_circle"}</span><span>${escAttr(msg)}</span>`;t.className=warn?"m3-snackbar warn":"m3-snackbar";clearTimeout(window._toastTimer);window._toastTimer=setTimeout(()=>t.classList.add("hidden"),3400);}

    function renderLinearProgressMarkup(cls=""){return `<div class="m3-linear-progress ${cls}" role="progressbar" aria-label="Loading"><div class="m3-linear-bar primary"></div><div class="m3-linear-bar secondary"></div><div class="m3-linear-stop-dot"></div></div>`;}

    function startSmartLoader(container,title="Connecting to KL ERP..."){
      const start=Date.now();beginGlobalProgress(false);
      container.innerHTML=`<div class="m3-loading-surface" id="activeLoaderCard"><div class="m3-loading-header"><div class="m3-loading-title" id="activeLoaderTitle"><span class="material-symbols-rounded">cloud_sync</span><span>${escAttr(title)}</span></div><div class="m3-timer-chip" id="activeLoaderTimer">0.0s</div></div>${renderLinearProgressMarkup()}<div class="m3-loading-sub" id="activeLoaderSub">Fetching live records from newerp.kluniversity.in...</div></div>`;
      const timer=setInterval(()=>{
        const e=(Date.now()-start)/1000,card=container.querySelector("#activeLoaderCard"),tEl=container.querySelector("#activeLoaderTitle span:last-child"),sEl=container.querySelector("#activeLoaderSub"),tmr=container.querySelector("#activeLoaderTimer"),bar=container.querySelector(".m3-linear-progress");
        if(!card||!tmr){clearInterval(timer);return;}
        tmr.textContent=`${e.toFixed(1)}s`;
        if(e>=8){card.classList.add("slow-mode");if(bar)bar.classList.add("slow");document.getElementById("globalLinearProgress")?.classList.add("slow");if(tEl)tEl.textContent="Almost there! Holding upstream connection...";if(sEl)sEl.textContent="KL ERP servers are under heavy load. Automatic retries are active — please hold on.";}
        else if(e>=3.5){card.classList.add("slow-mode");if(bar)bar.classList.add("slow");document.getElementById("globalLinearProgress")?.classList.add("slow");if(tEl)tEl.textContent="Upstream server responding slowly...";if(sEl)sEl.textContent="Retrying and waiting for newerp.kluniversity.in response...";}
      },200);
      return()=>{clearInterval(timer);endGlobalProgress();};
    }

    function startLoginBanner(banner,text){
      const start=Date.now();beginGlobalProgress(false);
      banner.className="m3-banner info";
      banner.innerHTML=`<div class="m3-banner-row"><span id="loginBannerTxt" style="font-weight:600;">${escAttr(text)}</span><span class="mono" id="loginBannerTimer" style="font-size:12px;">0s</span></div>${renderLinearProgressMarkup()}`;
      const timer=setInterval(()=>{
        const e=(Date.now()-start)/1000,txt=banner.querySelector("#loginBannerTxt"),tmr=banner.querySelector("#loginBannerTimer"),bar=banner.querySelector(".m3-linear-progress");
        if(!txt){clearInterval(timer);return;}
        if(tmr)tmr.textContent=`${e.toFixed(0)}s`;
        if(e>=7.5){banner.className="m3-banner slow";if(bar)bar.classList.add("slow");txt.textContent="Almost there — holding connection to KL ERP servers...";}
        else if(e>=3.5){banner.className="m3-banner slow";if(bar)bar.classList.add("slow");txt.textContent="KL ERP servers are slow right now — retrying automatically...";}
      },300);
      return()=>{clearInterval(timer);endGlobalProgress();banner.className="m3-banner hidden";};
    }

    function formatLoginError(raw){const c=String(raw||"").trim(),l=c.toLowerCase();if(/captcha|verification code|verification text/.test(l))return"Captcha was incorrect or expired. Please check the new captcha and try again.";if(/incorrect|invalid.*(credential|password|username)|wrong password|wrong username|credential.*invalid|authentication failed|failed to authenticate|login failed|unauthorized/.test(l))return"Incorrect University ID or password. Please verify your credentials and try again.";if(/timeout|failed to fetch|network|offline|gateway/.test(l))return"Sign-in could not reach KL ERP. Check your connection and try again.";return c||"Unable to sign in. Please check your credentials and connection.";}
    function classifyError(err){const m=String(err?.message||err||"Unknown network error"),l=m.toLowerCase();if(l.includes("session expired")||l.includes("401"))return{title:"Session Expired",detail:"Your KL ERP session timed out. Please sign in again.",retryable:false};if(l.includes("abort")||l.includes("timeout")||l.includes("504")||l.includes("502"))return{title:"KL ERP Server Timed Out",detail:"The upstream university server (newerp.kluniversity.in) took too long to respond.",retryable:true};if(l.includes("failed to fetch")||l.includes("networkerror")||l.includes("offline"))return{title:"Network Connection Lost",detail:"Unable to reach the gateway. Check your internet connection and retry.",retryable:true};if(l.includes("rate limit"))return{title:"Refresh Rate Limit",detail:m,retryable:false};return{title:"Unable to Load Data",detail:m,retryable:true};}
    function renderErrorCard(container,err,retryFn){if(err?.staleSession||err?.staleRequest)return;const i=classifyError(err);container.innerHTML=`<div class="m3-error-card"><div class="m3-error-card-info"><span class="material-symbols-rounded" style="font-size:24px;margin-top:2px;">error</span><div><div style="font-weight:700;font-size:15px;margin-bottom:2px;">${escAttr(i.title)}</div><div style="font-size:13px;opacity:0.92;">${escAttr(i.detail)}</div></div></div>${i.retryable&&retryFn?`<button class="m3-btn m3-btn-filled" onclick="${retryFn}"><span class="material-symbols-rounded">refresh</span>Retry Now</button>`:""}</div>`;}
    function isLoginRejection(err){const message=String(err?.message||err||"").toLowerCase();if(/timeout|failed to fetch|network|offline|gateway|session expired|abort|server returned status 5/.test(message))return false;return !!err?.noRetry||/incorrect|invalid|wrong|captcha|verification|credential|password|username|authentication|login failed|unauthorized/.test(message);}
    function handleLoadFailure(container,err,retryFn,fresh=false){if(err?.staleSession||err?.staleRequest)return;if(fresh){showToast(`Refresh failed: ${classifyError(err).detail}`,true);return;}renderErrorCard(container,err,retryFn);}

    async function fetchWithTimeout(url,opts={},ms=22000){const c=new AbortController(),id=setTimeout(()=>c.abort(),ms);try{return await fetch(url,{...opts,signal:c.signal});}catch(e){if(e.name==="AbortError")throw new Error("Request timed out waiting for KL ERP server.");throw e;}finally{clearTimeout(id);}}
    async function apiCall(endpoint,opts={},cfg={}){
      const generation=sessionGeneration,maxRetries=typeof cfg.retries==="number"?cfg.retries:2,ms=cfg.timeoutMs||22000;let lastErr;
      for(let attempt=0;attempt<=maxRetries;attempt++){
        try{
          if(attempt>0){const s=document.getElementById("activeLoaderSub");if(s)s.textContent=`Upstream hiccup — automatic retry ${attempt} of ${maxRetries}...`;await sleep(750*Math.pow(2,attempt-1));}
          if(generation!==sessionGeneration){const e=new Error("The session changed while this request was running.");e.noRetry=true;e.staleSession=true;throw e;}
          const res=await fetchWithTimeout(apiUrl(endpoint),{...opts,cache:"no-store",headers:{"Content-Type":"application/json","X-ERP-Cookies":getCookies(),...(opts.headers||{})}},ms);
          if(generation!==sessionGeneration){const e=new Error("The session changed while this request was running.");e.noRetry=true;e.staleSession=true;throw e;}
          let d;try{d=await res.json();}catch{throw new Error(`Invalid response received from server (HTTP ${res.status}).`);}
          if(generation!==sessionGeneration){const e=new Error("The session changed while this request was running.");e.noRetry=true;e.staleSession=true;throw e;}
          const nc=res.headers.get("X-ERP-Cookies");if(nc)setCookies(nc);
          if(d.needLogin||(res.status===401&&endpoint!=="/api/login")){clearSessionState();showLogin(false,true);const ae=new Error("Session expired. Please sign in again.");ae.noRetry=true;throw ae;}
          if(!res.ok){const e=new Error(d.error||`Server returned status ${res.status}`);if(res.status>=400&&res.status<500&&res.status!==408&&res.status!==429)e.noRetry=true;throw e;}
          return d;
        }catch(e){lastErr=e;if(e.noRetry||attempt===maxRetries)throw e;}
      }throw lastErr;
    }

    function getCachedOrFetch(key,fn,fresh=false){
      if(fresh){const q=consumeFreshQuota();if(!q.allowed){const m=`Rate limit reached (max 5 server refreshes/min). Please wait ${q.waitSec}s before trying again.`;showToast(m,true);const e=new Error(m);e.noRetry=true;return Promise.reject(e);}requestVersions.set(key,(requestVersions.get(key)||0)+1);prefetchCache.delete(key);inflightRequests.delete(key);showToast(`Fetching fresh data from server (${q.remaining} refreshes left this min)...`);}
      if(prefetchCache.has(key))return Promise.resolve(prefetchCache.get(key));
      if(inflightRequests.has(key))return inflightRequests.get(key);
      const generation=sessionGeneration,version=requestVersions.get(key)||0;let p;
      p=Promise.resolve().then(fn).then(d=>{
        if(generation!==sessionGeneration){const e=new Error("The session changed while this request was running.");e.noRetry=true;e.staleSession=true;throw e;}
        if(version!==(requestVersions.get(key)||0)){const e=new Error("A newer request replaced this response.");e.noRetry=true;e.staleRequest=true;throw e;}
        prefetchCache.set(key,d);if(inflightRequests.get(key)===p)inflightRequests.delete(key);return d;
      }).catch(e=>{if(inflightRequests.get(key)===p)inflightRequests.delete(key);throw e;});
      inflightRequests.set(key,p);return p;
    }
    function isCurrentTermSelection(ayId,semId,ay,sem){return document.getElementById(ayId)?.value===ay&&document.getElementById(semId)?.value===sem;}

    function prefetchEndpoint(t){
      if(!getCookies())return;
      if(t==="endexam"){const a=document.getElementById("eeAy").value,s=document.getElementById("eeSem").value;getCachedOrFetch(`endexam:${a}:${s}`,()=>apiCall("/api/endexam",{method:"POST",body:JSON.stringify({academicyear:a,semester:s})},{retries:1})).catch(()=>{});}
      else if(t==="internals"){const a=document.getElementById("intAy").value,s=document.getElementById("intSem").value;getCachedOrFetch(`internals:${a}:${s}`,()=>apiCall("/api/internals",{method:"POST",body:JSON.stringify({academicyear:a,semester:s})},{retries:1})).catch(()=>{});}
      else if(t==="attendance"){const a=document.getElementById("attAy").value,s=document.getElementById("attSem").value;getCachedOrFetch(`attendance:${a}:${s}`,()=>apiCall("/api/attendance",{method:"POST",body:JSON.stringify({academicyear:a,semesterid:s})},{retries:1})).catch(()=>{});}
      else if(t==="timetable"){const a=document.getElementById("ttAy").value,s=document.getElementById("ttSem").value;getCachedOrFetch(`timetable:${a}:${s}`,()=>apiCall(`/api/timetable?academicyear=${a}&semesterid=${s}`,{},{retries:1})).catch(()=>{});}
      else if(t==="handouts"){const a=document.getElementById("hoAy").value,s=document.getElementById("hoSem").value;getCachedOrFetch(`handouts:${a}:${s}`,()=>apiCall("/api/handouts",{method:"POST",body:JSON.stringify({academicyear:a,semester:s})},{retries:1})).catch(()=>{});}
    }

    function populateSelects(){
      const d=getDefaultAyCode();
      for(const i of["eeAy","intAy","attAy","ttAy","hoAy"])document.getElementById(i).innerHTML=AY_OPTIONS.map(([v,l])=>`<option value="${v}" ${v===d?"selected":""}>${l}</option>`).join("");
      for(const i of["eeSem","intSem","attSem","ttSem","hoSem"])document.getElementById(i).innerHTML=SEM_FULL.map(([v,l])=>`<option value="${v}" ${v==="1"?"selected":""}>${l}</option>`).join("");
    }
    function getSavedLogin(){try{const saved=JSON.parse(storageGet(SAVED_LOGIN_KEY,"null"));return saved&&typeof saved.username==="string"&&typeof saved.password==="string"&&saved.username&&saved.password?saved:null;}catch{return null;}}
    function restoreSavedLogin(){
      const saved=getSavedLogin(),user=document.getElementById("username"),pass=document.getElementById("password"),button=document.getElementById("savedLoginBtn");
      if(user&&saved)user.value=saved.username;
      if(pass&&saved)pass.value=saved.password;
      if(button)button.classList.toggle("hidden",!saved);
      return saved;
    }
    function saveLoginCredentials(){
      const username=document.getElementById("username")?.value.trim(),password=document.getElementById("password")?.value;
      if(username&&password)storageSet(SAVED_LOGIN_KEY,JSON.stringify({username,password}));
    }
    function showLogin(keepErr=false,autoRelogin=false,manualLogout=false){sessionGeneration++;internalsCalcGeneration++;autoSubmitSuppressed=false;manualLogoutRequiresAction=manualLogout;document.getElementById("appView").classList.add("hidden");document.getElementById("loginView").classList.remove("hidden");restoreSavedLogin();initLogin(false,keepErr,autoRelogin);}
    function showApp(){document.getElementById("loginView").classList.add("hidden");document.getElementById("appView").classList.remove("hidden");}

    const CAPTCHA_OCR_ROOT = "./2.0.2_0/";
    let captchaOcrRuntimePromise = null;
    let captchaOcrMetadataPromise = null;
    let captchaOcrSessionPromise = null;
    let captchaSolveGeneration = 0;
    let captchaLastSource = "";

    function captchaOcrAssetUrl(path) {
      return new URL(path, new URL(CAPTCHA_OCR_ROOT, document.baseURI)).href;
    }

    function setCaptchaAssistStatus(message, state = "") {
      const status = document.getElementById("captchaAssistStatus");
      if (!status) return;
      status.textContent = message;
      status.dataset.state = state;
      status.classList.toggle("hidden", !message);
    }

    function loadCaptchaOcrRuntime() {
      if (globalThis.ort?.InferenceSession?.create) return Promise.resolve(globalThis.ort);
      if (!captchaOcrRuntimePromise) {
        captchaOcrRuntimePromise = new Promise((resolve, reject) => {
          const script = document.createElement("script");
          script.src = captchaOcrAssetUrl("lib/onnxruntime/ort.min.js");
          script.async = true;
          script.onload = () => globalThis.ort?.InferenceSession?.create
            ? resolve(globalThis.ort)
            : reject(new Error("ONNX Runtime did not initialize."));
          script.onerror = () => reject(new Error("Could not load the local captcha reader."));
          document.head.appendChild(script);
        }).catch(error => {
          captchaOcrRuntimePromise = null;
          throw error;
        });
      }
      return captchaOcrRuntimePromise;
    }

    function loadCaptchaOcrMetadata() {
      if (!captchaOcrMetadataPromise) {
        captchaOcrMetadataPromise = fetch(captchaOcrAssetUrl("model/klerp/klerp_crnn.json"))
          .then(response => {
            if (!response.ok) throw new Error("Could not load captcha model metadata.");
            return response.json();
          })
          .catch(error => {
            captchaOcrMetadataPromise = null;
            throw error;
          });
      }
      return captchaOcrMetadataPromise;
    }

    function loadCaptchaOcrSession() {
      if (!captchaOcrSessionPromise) {
        captchaOcrSessionPromise = loadCaptchaOcrRuntime().then(ort => {
          if (ort.env?.wasm) {
            ort.env.wasm.wasmPaths = captchaOcrAssetUrl("lib/onnxruntime/");
            ort.env.wasm.numThreads = 1;
          }
          return ort.InferenceSession.create(
            captchaOcrAssetUrl("model/klerp/klerp_crnn.onnx"),
            { executionProviders: ["wasm"] }
          );
        }).catch(error => {
          captchaOcrSessionPromise = null;
          throw error;
        });
      }
      return captchaOcrSessionPromise;
    }

    function processKlerpCaptchaImage(image, width, height) {
      if (!image || !image.complete || !image.naturalWidth || !image.naturalHeight) {
        throw new Error("Captcha image is not ready.");
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("Could not prepare captcha image.");
      context.drawImage(image, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height).data;
      const input = new Float32Array(width * height);
      let maxAlpha = 0;
      let minAlpha = 1;
      for (let i = 3; i < pixels.length; i += 4) {
        const alpha = pixels[i] / 255;
        maxAlpha = Math.max(maxAlpha, alpha);
        minAlpha = Math.min(minAlpha, alpha);
      }
      const useAlpha = maxAlpha - minAlpha > 0.1;
      for (let index = 0; index < input.length; index += 1) {
        const offset = index * 4;
        if (useAlpha) {
          input[index] = pixels[offset + 3] / 255;
        } else {
          const gray = 0.299 * pixels[offset] + 0.587 * pixels[offset + 1] + 0.114 * pixels[offset + 2];
          input[index] = (255 - gray) / 255;
        }
      }
      return input;
    }

    function decodeKlerpCaptcha(output, vocabulary, blankIndex = 0) {
      const dims = Array.from(output?.dims || []);
      let timeSteps, classCount;
      if (dims.length === 3 && dims[0] === 1) [, timeSteps, classCount] = dims;
      else if (dims.length === 2) [timeSteps, classCount] = dims;
      else throw new Error(`Unexpected captcha model output shape: ${dims.join(" x ")}`);
      if (classCount !== vocabulary.length || blankIndex < 0 || blankIndex >= classCount) {
        throw new Error("Captcha model output does not match its vocabulary.");
      }
      const logits = output.data;
      if (!logits || logits.length < timeSteps * classCount) throw new Error("Captcha model output is incomplete.");
      let previous = blankIndex;
      let text = "";
      for (let time = 0; time < timeSteps; time += 1) {
        let bestIndex = 0;
        let bestValue = -Infinity;
        for (let index = 0; index < classCount; index += 1) {
          const value = logits[time * classCount + index];
          if (value > bestValue) { bestValue = value; bestIndex = index; }
        }
        if (bestIndex !== blankIndex && bestIndex !== previous) {
          const token = vocabulary[bestIndex];
          if (typeof token !== "string" || !token) throw new Error("Captcha model returned an invalid character.");
          text += token;
        }
        previous = bestIndex;
      }
      return text;
    }

    async function recognizeKlerpCaptcha(image) {
      const [metadata, session] = await Promise.all([loadCaptchaOcrMetadata(), loadCaptchaOcrSession()]);
      const width = metadata.img_w || metadata.imageWidth || 120;
      const height = metadata.img_h || metadata.imageHeight || 50;
      const pixels = processKlerpCaptchaImage(image, width, height);
      const ort = globalThis.ort;
      const input = new ort.Tensor("float32", pixels, [1, 1, height, width]);
      const inputName = session.inputNames.includes("input") ? "input" : session.inputNames[0];
      const outputs = await session.run({ [inputName]: input });
      const output = outputs.logits || outputs[session.outputNames[0]];
      const vocabulary = metadata.vocabulary || ["", ...(metadata.alphabet || "").split("")];
      const blankIndex = metadata.blank_idx ?? metadata.blankIndex ?? 0;
      return decodeKlerpCaptcha(output, vocabulary, blankIndex);
    }

    function fillCaptchaInput(value) {
      const input = document.getElementById("captchaInput");
      if (!input || !value) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (setter) setter.call(input, value);
      else input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    async function requestCaptchaAutoFill(image = document.getElementById("captchaImg")) {
      if (!image) return;
      const source = image.currentSrc || image.src;
      if (!source || source === captchaLastSource) return;
      if (!image.complete || !image.naturalWidth) {
        if (image.dataset.ocrWaitingSource !== source) {
          image.dataset.ocrWaitingSource = source;
          image.addEventListener("load", () => {
            if (image.dataset.ocrWaitingSource === source) delete image.dataset.ocrWaitingSource;
            if ((image.currentSrc || image.src) === source) requestCaptchaAutoFill(image);
          }, { once: true });
          image.addEventListener("error", () => {
            if ((image.currentSrc || image.src) === source) {
              document.getElementById("captchaWrap")?.classList.remove("captcha-auto-mode");
              setCaptchaAssistStatus("Captcha image did not load. Please request another one.", "error");
            }
          }, { once: true });
        }
        return;
      }
      captchaLastSource = source;
      const generation = ++captchaSolveGeneration;
      setCaptchaAssistStatus("Reading captcha locally...", "loading");
      try {
        const text = (await recognizeKlerpCaptcha(image)).trim();
        if (generation !== captchaSolveGeneration || source !== (image.currentSrc || image.src)) return;
        if (!text || !fillCaptchaInput(text)) {
          document.getElementById("captchaWrap")?.classList.remove("captcha-auto-mode");
          setCaptchaAssistStatus("Could not read this captcha. Please enter it manually.", "error");
          return;
        }
        const username=document.getElementById("username")?.value.trim(),password=document.getElementById("password")?.value;
        const credentialsReady=!!(username&&password);
        const manualAfterFailures=loginFailureCount>=2;
        const shouldSubmit=credentialsReady&&(captchaAutoSubmitPending||(!manualAfterFailures&&!autoSubmitSuppressed&&!manualLogoutRequiresAction));
        if(shouldSubmit)captchaAutoSubmitPending=false;
        const captchaWrap=document.getElementById("captchaWrap");
        captchaWrap?.classList.toggle("captcha-auto-mode",loginFailureCount<2);
        const readyMessage=manualAfterFailures?"Two sign-in attempts failed. Check the visible captcha and click Sign In.":shouldSubmit?"Captcha read. Signing in now...":manualLogoutRequiresAction?(!password?"Captcha read. Enter your password, then select Sign In.":"Captcha read. Select Sign In or Use saved login to continue."):!password?"Captcha read. Enter your password to sign in.":!username?"Captcha read. Enter your University ID to sign in.":"Captcha read automatically. Select Sign In when ready.";
        setCaptchaAssistStatus(readyMessage, "ready");
        if(shouldSubmit)void submitLoginCredentials();
      } catch (error) {
        if (generation !== captchaSolveGeneration || source !== (image.currentSrc || image.src)) return;
        console.warn("Captcha auto-fill failed:", error);
        captchaAutoSubmitPending=false;
        document.getElementById("captchaWrap")?.classList.remove("captcha-auto-mode");
        setCaptchaAssistStatus("Auto-fill is unavailable. Please enter the captcha manually.", "error");
      }
    }

    function bindCaptchaAutoFill() {
      const image = document.getElementById("captchaImg");
      if (!image || image.dataset.ocrAutoFillBound === "true") return;
      image.dataset.ocrAutoFillBound = "true";
      image.addEventListener("load", () => requestCaptchaAutoFill(image));
      const observer = new MutationObserver(() => requestCaptchaAutoFill(image));
      observer.observe(image, { attributes: true, attributeFilter: ["src"] });
    }

    async function initLogin(reset=false,keepErr=false,autoRelogin=false){
      const saved=restoreSavedLogin();
      captchaNotRequired=false;
      const captchaInput=document.getElementById("captchaInput"),captchaWrap=document.getElementById("captchaWrap");
      if(captchaInput)captchaInput.value="";
      captchaWrap?.classList.remove("captcha-auto-mode");
      if(autoRelogin){
        captchaAutoSubmitPending=!!saved;
        const status=saved?"Session expired. Relogging in now...":"Session expired. Sign in manually to continue.";
        setCaptchaAssistStatus(status,saved?"loading":"error");
      }else setCaptchaAssistStatus("Fetching a new captcha...","loading");
      if(reset){
        storageRemove("kl_erp_cookies");
        const captchaInput=document.getElementById("captchaInput");
        if(captchaInput)captchaInput.value="";
        captchaLastSource="";
        captchaSolveGeneration++;
        setCaptchaAssistStatus("Fetching a new captcha...","loading");
      }
      const err=document.getElementById("loginErr"),banner=document.getElementById("loginStatusBanner"),refBtn=document.getElementById("refreshCapBtn");
      if(!keepErr)err.classList.add("hidden");if(refBtn)refBtn.disabled=true;
      const stop=startLoginBanner(banner,"Connecting to KL ERP & fetching captcha...");
      try{
        let d=null;for(let a=0;a<=2;a++){try{if(a>0)await sleep(600*a);const r=await fetchWithTimeout(apiUrl("/api/init-login"),{headers:{"X-ERP-Cookies":getCookies()}},18000);d=await r.json();break;}catch(e){if(a===2)throw e;}}
        if(d.cookies)setCookies(d.cookies);
        if(d.alreadyLoggedIn){stop();showApp();switchTab("dashboard");return;}
        loginMeta=d.formMeta;
        if(d.captchaDataUrl){
          const captchaWrap=document.getElementById("captchaWrap"),captchaImg=document.getElementById("captchaImg"),captchaInput=document.getElementById("captchaInput");
          if(captchaInput)captchaInput.value="";
          captchaLastSource="";
          captchaSolveGeneration++;
          captchaWrap.classList.remove("captcha-auto-mode");
          if(!autoRelogin)setCaptchaAssistStatus("Reading captcha locally...","loading");
          captchaWrap.classList.remove("hidden");
          captchaImg.src=d.captchaDataUrl;
          requestCaptchaAutoFill(captchaImg);
        }else if(d.captchaRequired===false||d.noCaptchaRequired===true){
          captchaNotRequired=true;
          document.getElementById("captchaWrap")?.classList.add("hidden");
          setCaptchaAssistStatus("No captcha required.","ready");
          if(captchaAutoSubmitPending){captchaAutoSubmitPending=false;setCaptchaAssistStatus("No captcha required. Signing in now...","ready");void submitLoginCredentials();}
        }else{
          captchaAutoSubmitPending=false;
          captchaWrap?.classList.remove("captcha-auto-mode");
          setCaptchaAssistStatus("The server did not provide a captcha. Please retry sign in.","error");
        }
      }catch(e){
        captchaAutoSubmitPending=false;
        captchaWrap?.classList.remove("captcha-auto-mode");
        err.innerHTML=`<div class="m3-banner-row"><span>${escAttr(formatLoginError(e.message))}</span><button type="button" class="m3-btn m3-btn-filled m3-btn-sm" onclick="initLogin(true,false)">Retry</button></div>`;
        err.classList.remove("hidden");
        setCaptchaAssistStatus("Could not load the captcha. Retry or sign in manually if no captcha is required.","error");
      }
      finally{stop();if(refBtn)refBtn.disabled=false;}
    }

    async function submitLoginCredentials(){
      if(loginSubmitInFlight)return;
      manualLogoutRequiresAction=false;
      const btn=document.getElementById("loginBtn"),txt=document.getElementById("loginBtnText"),err=document.getElementById("loginErr"),banner=document.getElementById("loginStatusBanner");
      const captchaInput=document.getElementById("captchaInput"),captchaWrap=document.getElementById("captchaWrap");
      if(!captchaInput.value.trim()&&!captchaNotRequired){
        const status=document.getElementById("captchaAssistStatus");
        if(status?.dataset.state==="loading"){
          captchaAutoSubmitPending=true;
          setCaptchaAssistStatus("Reading captcha locally. Sign in will continue automatically...","loading");
        }else{
          captchaWrap.classList.remove("captcha-auto-mode");
          captchaInput.focus();
          setCaptchaAssistStatus("Please enter the captcha to continue.","error");
        }
        return;
      }
      loginSubmitInFlight=true;
      btn.disabled=true;txt.textContent="Signing In...";err.classList.add("hidden");
      const stop=startLoginBanner(banner,"Authenticating with KL ERP servers...");
      try{
        const d=await apiCall("/api/login",{method:"POST",body:JSON.stringify({username:document.getElementById("username").value.trim(),password:document.getElementById("password").value,captcha:captchaInput.value.trim(),formMeta:loginMeta})},{retries:1,timeoutMs:24000});
        if(d.success===false||d.error){const rejection=new Error(d.error||"Incorrect University ID or password.");rejection.noRetry=true;throw rejection;}
        saveLoginCredentials();
        loginFailureCount=0;
        clearSessionState();
        if(d.cookies)setCookies(d.cookies);
        stop();showApp();switchTab("dashboard");
      }catch(x){stop();if(isLoginRejection(x))loginFailureCount++;err.innerHTML=`<div class="m3-banner-row"><span>${escAttr(formatLoginError(x.message))}</span></div>`;err.classList.remove("hidden");captchaInput.value="";captchaAutoSubmitPending=false;autoSubmitSuppressed=true;initLogin(false,true).then(()=>{if(loginFailureCount>=2){captchaWrap.classList.remove("captcha-auto-mode");setCaptchaAssistStatus("Two sign-in attempts failed. Check the visible captcha and click Sign In.","error");}});}
      finally{btn.disabled=false;txt.textContent="Sign In";loginSubmitInFlight=false;}
    }

    function useSavedLogin(){
      const saved=getSavedLogin();
      if(!saved){restoreSavedLogin();return;}
      document.getElementById("username").value=saved.username;
      document.getElementById("password").value=saved.password;
      manualLogoutRequiresAction=false;
      autoSubmitSuppressed=false;
      captchaAutoSubmitPending=true;
      const captchaInput=document.getElementById("captchaInput"),status=document.getElementById("captchaAssistStatus");
      if((captchaInput.value.trim()||captchaNotRequired)&&status?.dataset.state==="ready"){captchaAutoSubmitPending=false;void submitLoginCredentials();return;}
      setCaptchaAssistStatus("Using saved login. Reading captcha and signing in...","loading");
      if(!document.getElementById("captchaImg")?.src)initLogin(true,false);
    }

    function maybeAutoSubmitReadyLogin(){
      if(autoSubmitSuppressed||manualLogoutRequiresAction||loginSubmitInFlight)return;
      const username=document.getElementById("username")?.value.trim(),password=document.getElementById("password")?.value;
      const captchaInput=document.getElementById("captchaInput"),status=document.getElementById("captchaAssistStatus");
      if(!username||!password||status?.dataset.state!=="ready"||(!captchaNotRequired&&!captchaInput?.value.trim()))return;
      captchaAutoSubmitPending=false;
      void submitLoginCredentials();
    }

    ["username","password"].forEach(id=>document.getElementById(id)?.addEventListener("change",()=>{
      autoSubmitSuppressed=false;
      maybeAutoSubmitReadyLogin();
    }));

    document.getElementById("loginForm").addEventListener("submit",event=>{
      event.preventDefault();
      void submitLoginCredentials();
    });

    function clearSessionState() {
      sessionGeneration++;
      internalsCalcGeneration++;
      clearInterval(dashTimerInterval);
      dashTimerInterval = null;

      storageRemove("kl_erp_cookies");
      storageRemove(FACULTY_STORAGE_KEY);
      storageRemove(LATEST_TERM_STORAGE_KEY);

      prefetchCache.clear();
      inflightRequests.clear();
      requestVersions.clear();

      latestTimetableData = null;
      todaysHoliday = null;
      todaysHolidayDateKey = "";
      renderDashboardGreeting();
      dashboardSelectedDay = null;
      latestTermApplied = false;
      attTermApplied = false;
      eeTermApplied = false;
      latestAttendanceData = null;
      latestConsolidatedSubjects = [];
      latestInternalsData = null;
      currentHandoutData = null;
      selectedCos.clear();
      bunkState = {};

      for (const id of [
        "dashContent", "eeContent", "intContent", "attContent",
        "ttContent", "seatingContent", "feeDuesContent",
        "feeOrdersContent", "hoContent", "profileContent"
      ]) {
        const el = document.getElementById(id);
        if (el) {
          el.innerHTML = "";
          delete el.dataset.loadedKey;
        }
      }

      const cgpaMain = document.getElementById("cgpaMain");
      if (cgpaMain) {
        cgpaMain.classList.add("hidden");
        delete cgpaMain.dataset.rendered;
      }

      const sh = document.getElementById("studentHeader");
      const ss = document.getElementById("studentSub");
      const sa = document.getElementById("studentAvatar");
      if (sh) sh.textContent = "KL ERP Student";
      if (ss) ss.innerHTML = "<strong>Made by Bhargav</strong>";
      if (sa) sa.textContent = "KL";

      for (const [pid, bid] of [
        ["condStatusPanel", "toggleCondBtn"],
        ["bunkCalcPanel", "toggleBunkBtn"],
        ["multiCalcPanel", "toggleMultiBtn"]
      ]) {
        const panel = document.getElementById(pid);
        const btn = document.getElementById(bid);
        if (panel) panel.classList.add("hidden");
        if (btn) { btn.classList.remove("m3-btn-tonal"); btn.classList.add("m3-btn-outlined"); }
      }

      if (typeof populateSelects === "function") populateSelects();
    }

    function logout(){captchaAutoSubmitPending=false;clearSessionState();showLogin(false,false,true);}

function switchTab(t){
      if(t!=="dashboard"&&dashTimerInterval){clearInterval(dashTimerInterval);dashTimerInterval=null;}
      document.querySelectorAll(".m3-nav-chip[data-tab]").forEach(b=>{
        const on = b.dataset.tab === t;
        b.classList.toggle("active", on);
        if (on && window.innerWidth <= 768) {
          const nav=b.parentElement;
          nav?.scrollTo({left:b.offsetLeft-(nav.clientWidth-b.offsetWidth)/2,behavior:"smooth"});
        }
      });
      for(const n of["dashboard","cgpa","endexam","internals","attendance","timetable","seating","feedues","feeorders","handouts","profile"]){
        const el=document.getElementById(`tab-${n}`);
        if(!el)continue;
        if(n===t){el.classList.remove("hidden");el.classList.remove("anim-in");void el.offsetWidth;el.classList.add("anim-in");}else el.classList.add("hidden");
      }
      if(t==="dashboard")loadDashboard(false);
      if(t==="cgpa")loadCgpa(false);
      if(t==="endexam"){
        if(!eeTermApplied){
          ensureFacultyCacheLoaded(false).then(()=>{
            if(!eeTermApplied&&getLatestTerm()){
              applyPreviousTermToSelect("eeAy","eeSem");
              eeTermApplied=true;
            }
            loadEndExam(false);
          });
        }else{
          loadEndExam(false);
        }
      }
      if(t==="attendance"){
        if(!attTermApplied){
          ensureFacultyCacheLoaded(false).then(()=>{
            if(!attTermApplied&&getLatestTerm()){
              applyLatestTermToSelect("attAy","attSem");
              attTermApplied=true;
            }
            loadAttendance(false);
          });
        }else{
          loadAttendance(false);
        }
      }
      if(t==="seating")loadSeating(false);
      if(t==="feedues")loadFeeDues(false);
      if(t==="feeorders")loadFeeOrders(false);
      if(t==="profile")loadProfile(false);
    }

    async function loadCgpa(fresh=false){
      const lEl=document.getElementById("cgpaLoader"),mEl=document.getElementById("cgpaMain");
      if(!fresh&&prefetchCache.has("cgpa")&&mEl.dataset.rendered==="1")return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else{mEl.classList.add("hidden");if(!prefetchCache.has("cgpa"))stop=startSmartLoader(lEl,"Loading Academic Profile & CGPA...");}
      try{
        const d=await getCachedOrFetch("cgpa",()=>apiCall("/api/cgpa"),fresh);
        stop();if(fresh)endGlobalProgress();lEl.innerHTML="";mEl.classList.remove("hidden");mEl.dataset.rendered="1";
        const s=d.stats&&typeof d.stats==="object"?d.stats:{},semesters=Array.isArray(d.semesters)?d.semesters:[],courses=Array.isArray(d.courses)?d.courses:[],name=String(s.student_name||"KL ERP Student");
        document.getElementById("studentHeader").textContent=name;
        document.getElementById("studentSub").innerHTML=s.university_id?`${escAttr(s.university_id)} • <strong>Made by Bhargav</strong>`:"<strong>Made by Bhargav</strong>";
        document.getElementById("studentAvatar").textContent=name.split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join("")||"KL";
        document.getElementById("cgpaStats").innerHTML=`<div class="m3-stat-card"><div class="stat-label"><span class="material-symbols-rounded" style="font-size:16px;">grade</span>Cumulative GPA</div><div class="stat-val ok">${escAttr(s.cgpa)}</div></div><div class="m3-stat-card"><div class="stat-label"><span class="material-symbols-rounded" style="font-size:16px;">verified</span>Credits (Obt / Reg)</div><div class="stat-val">${escAttr(s.obtained_credits)} / ${escAttr(s.registered_credits)}</div></div><div class="m3-stat-card"><div class="stat-label"><span class="material-symbols-rounded" style="font-size:16px;">functions</span>Cumulative Points</div><div class="stat-val">${escAttr(s.cumulative_points)}</div></div><div class="m3-stat-card"><div class="stat-label"><span class="material-symbols-rounded" style="font-size:16px;">hourglass_empty</span>Awaiting Credits</div><div class="stat-val">${escAttr(s.awaiting_credits)}</div></div>`;
        document.getElementById("cgpaSems").innerHTML=semesters.map(sem=>`<div class="m3-sem-card"><div style="color:var(--md-sys-color-primary);font-weight:700;font-size:13px;">${escAttr(sem.label)}</div><div style="font-size:22px;font-weight:700;color:var(--md-status-ok);">${escAttr(sem.sgpa)} <span style="font-size:12px;font-weight:600;color:var(--md-sys-color-on-surface-variant);">SGPA</span></div><div style="font-size:12.5px;color:var(--md-sys-color-on-surface-variant);">${escAttr(sem.courses_count)} Courses • ${escAttr(sem.credits)} Cr • ${escAttr(sem.points)} Pts</div></div>`).join("");
        document.querySelector("#cgpaTable tbody").innerHTML=courses.map(c=>`<tr><td data-label="#">${escAttr(c.index)}</td><td data-label="Code" class="mono" style="color:var(--md-sys-color-primary);font-weight:600;">${escAttr(c.course_code)}</td><td data-label="Course Name" style="font-weight:500;">${escAttr(c.course_name)}</td><td data-label="Semester">${escAttr(c.academic_year)} (${escAttr(c.semester)})</td><td data-label="Grade"><span class="m3-badge ${c.grade==="F"?"fail":"pass"}">${escAttr(c.grade)}</span></td><td data-label="Points">${escAttr(c.grade_point)}</td><td data-label="Credits">${escAttr(c.credits)}</td><td data-label="Status"><span class="m3-badge ${c.promotion==="F"?"fail":"pass"}">${escAttr(c.promotion)}</span></td><td data-label="Details">${c.view_href?`<button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="openBreakdown('${escJs(c.view_href)}','${escJs(c.course_code)}')">View</button>`:"—"}</td></tr>`).join("");
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(lEl,e,"loadCgpa(false)",fresh);}
    }
    function filterCgpaTable(){const q=document.getElementById("cgpaFilter").value.toLowerCase();document.querySelectorAll("#cgpaTable tbody tr").forEach(tr=>{tr.style.display=tr.innerText.toLowerCase().includes(q)?"":"none";});}

    async function loadEndExam(fresh=false){
      const box=document.getElementById("eeContent"),ay=document.getElementById("eeAy").value,sem=document.getElementById("eeSem").value,k=`endexam:${ay}:${sem}`;
      if(!fresh&&prefetchCache.has(k)&&box.dataset.loadedKey===k)return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has(k))stop=startSmartLoader(box,"Fetching Semester-End Results...");
      try{
        const d=await getCachedOrFetch(k,()=>apiCall("/api/endexam",{method:"POST",body:JSON.stringify({academicyear:ay,semester:sem})}),fresh);
        if(!isCurrentTermSelection("eeAy","eeSem",ay,sem)){stop();if(fresh)endGlobalProgress();return;}
        stop();if(fresh)endGlobalProgress();box.dataset.loadedKey=k;
        if(!Array.isArray(d.courses)||!d.courses.length){box.innerHTML=`<div class="m3-stat-card">No courses declared for this term. ${escAttr(Array.isArray(d.notices)?d.notices.join(" "):"")}</div>`;return;}
        box.innerHTML=`<div class="stats-grid"><div class="m3-stat-card"><div class="stat-label">Term SGPA</div><div class="stat-val ok">${escAttr(d.sgpa)}</div></div><div class="m3-stat-card"><div class="stat-label">Total Credits</div><div class="stat-val">${escAttr(d.total_credits)}</div></div><div class="m3-stat-card"><div class="stat-label">Total Points</div><div class="stat-val">${escAttr(d.total_points)}</div></div></div><div class="m3-table-container"><table><thead><tr><th>#</th><th>Code</th><th>Course</th><th>Grade</th><th>Points</th><th>Credits</th><th>Status</th><th>Details</th></tr></thead><tbody>${d.courses.map(c=>`<tr><td data-label="#">${escAttr(c.index)}</td><td data-label="Code" class="mono" style="color:var(--md-sys-color-primary);font-weight:600;">${escAttr(c.course_code)}</td><td data-label="Course" style="font-weight:500;">${escAttr(c.course_name)}</td><td data-label="Grade"><span class="m3-badge ${c.grade==="F"?"fail":"pass"}">${escAttr(c.grade)}</span></td><td data-label="Points">${escAttr(c.grade_point)}</td><td data-label="Credits">${escAttr(c.credits)}</td><td data-label="Status">${escAttr(c.promotion)}</td><td data-label="Details">${c.view_href?`<button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="openBreakdown('${escJs(c.view_href)}','${escJs(c.course_code)}')">View</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`;
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadEndExam(false)",fresh);}
    }

    async function loadInternals(fresh=false){
      const box=document.getElementById("intContent"),ay=document.getElementById("intAy").value,sem=document.getElementById("intSem").value,k=`internals:${ay}:${sem}`;
      if(!fresh&&prefetchCache.has(k)&&box.dataset.loadedKey===k)return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has(k))stop=startSmartLoader(box,"Fetching Course Internal Marks...");
      try{
        const d=await getCachedOrFetch(k,()=>apiCall("/api/internals",{method:"POST",body:JSON.stringify({academicyear:ay,semester:sem})}),fresh);
        if(!isCurrentTermSelection("intAy","intSem",ay,sem)){stop();if(fresh)endGlobalProgress();return;}
        stop();if(fresh)endGlobalProgress();internalsCalcGeneration++;box.dataset.loadedKey=k;latestInternalsData=d;
        if(!Array.isArray(d.courses)||!d.courses.length){box.innerHTML=`<div class="m3-stat-card">No internal marks found for this term. ${escAttr(Array.isArray(d.notices)?d.notices.join(" "):"")}</div>`;return;}
        box.innerHTML=`<div class="m3-table-container"><table><thead><tr><th>#</th><th>Code</th><th>Course Name</th><th>Evaluation Components</th><th>Weighted Final (Expected)</th></tr></thead><tbody>${d.courses.map((c,i)=>`<tr><td data-label="#">${escAttr(c.index)}</td><td data-label="Code" class="mono" style="color:var(--md-sys-color-primary);font-weight:600;">${escAttr(c.course_code)}</td><td data-label="Course Name" style="font-weight:500;">${escAttr(c.course_name)}</td><td data-label="Components"><div>${(Array.isArray(c.components)?c.components:[]).map(m=>`<button class="comp-chip" onclick="openBreakdown('${escJs(m.href)}','${escJs(c.course_code+" - "+m.name)}')">${escAttr(m.name)}</button>`).join("")||"—"}</div></td><td data-label="Weighted Final" id="int-total-${i}" style="min-width:170px;"><span style="font-size:12px;color:var(--md-sys-color-on-surface-variant);">Queued (Subject #${i+1})...</span></td></tr>`).join("")}</tbody></table></div>`;
        runSequentialInternalsCalculation(fresh);
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadInternals(false)",fresh);}
    }

    function extractWeightedFromBreakdown(b){
      let wSum=0,mSum=0,found=false;
      if(b&&b.headers&&b.table_rows&&b.table_rows.length){
        const wI=b.headers.findIndex(h=>h.toLowerCase().includes("weighted")),mI=b.headers.findIndex(h=>h.toLowerCase().trim()==="weight");
        for(const r of b.table_rows){if(wI>=0&&r[wI]!==undefined){const v=parseFloat(String(r[wI]).replace(/[^0-9.-]/g,""));if(!Number.isNaN(v)){wSum+=v;found=true;}}if(mI>=0&&r[mI]!==undefined){const v=parseFloat(String(r[mI]).replace(/[^0-9.-]/g,""));if(!Number.isNaN(v))mSum+=v;}}
      }else if(b&&b.rows&&b.rows.length){
        for(const r of b.rows){const l=(r.label||"").toLowerCase();if(l.includes("weighted")){const v=parseFloat(String(r.value).replace(/[^0-9.-]/g,""));if(!Number.isNaN(v)){wSum+=v;found=true;}}else if(l==="weight"){const v=parseFloat(String(r.value).replace(/[^0-9.-]/g,""));if(!Number.isNaN(v))mSum+=v;}}
      }return{weightedSum:wSum,weightMaxSum:mSum,foundAny:found};
    }

    async function calculateSubjectWeightedTotal(idx,bypass=false){
      if(!latestInternalsData||!latestInternalsData.courses[idx])return;
      const c=latestInternalsData.courses[idx],el=document.getElementById(`int-total-${idx}`);if(!el)return;
      if(!c.components||!c.components.length){el.innerHTML=`<span style="color:var(--md-sys-color-on-surface-variant);font-size:12px;">No sections</span>`;return;}
      el.innerHTML=`<div style="display:flex;flex-direction:column;gap:5px;"><span style="font-size:11.5px;font-weight:600;color:var(--md-sys-color-primary);">Calculating (${c.components.length} sec)...</span>${renderLinearProgressMarkup()}</div>`;
      try{
        let tot=0,maxTot=0,cnt=0,failCnt=0;
        for(const comp of c.components){
          const k=`breakdown:${comp.href}`;if(bypass)prefetchCache.delete(k);
          const bd=await getCachedOrFetch(k,()=>apiCall(`/api/breakdown?path=${encodeURIComponent(comp.href)}`,{},{retries:2}),false).catch(()=>{failCnt++;return null;});
          if(!bd)continue;const{weightedSum,weightMaxSum,foundAny}=extractWeightedFromBreakdown(bd);if(foundAny){tot+=weightedSum;maxTot+=weightMaxSum;cnt++;}
        }
        if(cnt===0&&failCnt>0){el.innerHTML=`<button class="m3-btn m3-btn-danger m3-btn-sm" onclick="calculateSubjectWeightedTotal(${idx},true)"><span class="material-symbols-rounded" style="font-size:15px;">refresh</span>Retry</button>`;return;}
        if(cnt===0){el.innerHTML=`<span class="m3-badge warn">0.00 (Pending)</span>`;return;}
        const fmt=tot.toFixed(2),out=maxTot>0?` / ${maxTot.toFixed(0)}`:"",rat=maxTot>0?(tot/maxTot)*100:100,cls=rat>=60?"pass":rat>=40?"warn":"fail";
        el.innerHTML=`<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;"><span class="m3-badge ${cls}" style="font-size:12.5px;">${fmt}${out}</span><span style="font-size:11.5px;color:var(--md-sys-color-on-surface-variant);">(${cnt}/${c.components.length} sec)</span></div>`;
      }catch{el.innerHTML=`<button class="m3-btn m3-btn-danger m3-btn-sm" onclick="calculateSubjectWeightedTotal(${idx},true)"><span class="material-symbols-rounded" style="font-size:15px;">refresh</span>Retry</button>`;}
    }

    async function runSequentialInternalsCalculation(bypass=false){
      if(!latestInternalsData||!latestInternalsData.courses.length)return;
      const gen=++internalsCalcGeneration,tot=latestInternalsData.courses.length;
      for(let i=0;i<tot;i++){
        if(gen!==internalsCalcGeneration)return;await calculateSubjectWeightedTotal(i,bypass);if(gen!==internalsCalcGeneration)return;
        if(i<tot-1){const nxt=document.getElementById(`int-total-${i+1}`);if(nxt)nxt.innerHTML=`<span style="font-size:12px;color:var(--md-status-warn);font-weight:500;">Waiting 2s (rate-limit safe)...</span>`;await sleep(2000);}
      }
      if(gen===internalsCalcGeneration)showToast("All subject expected weighted marks calculated!");
    }

    function computeConsolidatedSubjects(rows){
      const W={L:100,P:50,S:25,T:25},N={L:"Lecture",P:"Practical",S:"Skill",T:"Tutorial"},G=new Map();
      for(const r of rows){
        const code=(r.course_code||"").trim();
        if(!G.has(code))G.set(code,{course_code:code,course_desc:r.course_desc,section:r.section,total_conducted:0,total_attended:0,total_absent:0,components:[]});
        const s=G.get(code),l=(r.ltps||"").trim().toUpperCase(),w=W[l]||100,cond=Number(r.conducted)||0,att=Number(r.attended)||0,abs=Number(r.absent)||0,p=cond>0?Math.ceil((att/cond)*100):Number(r.erp_pct||r.pct_num||0);
        s.total_conducted+=cond;s.total_attended+=att;s.total_absent+=abs;
        s.components.push({ltps:l,ltpsName:N[l]||l,weight:w,conducted:cond,attended:att,absent:abs,erpCompPct:p,displayPct:r.percentage,reg_href:r.reg_href||""});
      }
      return Array.from(G.values()).map(s=>{
        let wa=0,wc=0;for(const c of s.components){wa+=c.attended*c.weight;wc+=c.conducted*c.weight;}
        const exactPct=wc>0?(wa/wc)*100:0,roundedPct=wc>0?Math.ceil(exactPct-1e-9):0,exactDisplay=exactPct.toFixed(2);
        let sc,sl,bc,cc,dt;
        if(roundedPct>85){sc="SAFE";sl="No Condonation — No Need to Pay";bc="pass";cc="st-safe";dt=`Exact ${exactDisplay}% → rounded up to ${roundedPct}%. Safe above 85%.`;}
        else if(roundedPct===85){sc="RISK";sl="Safe (At Risk of Condonation)";bc="warn";cc="st-risk";dt=`Exact ${exactDisplay}% → rounded up to 85%. Borderline — missing classes may drop to 84%.`;}
        else if(roundedPct>=75){sc="CONDONATION";sl="Under Condonation — Need to Pay";bc="cond";cc="st-cond";dt=`Exact ${exactDisplay}% → rounded up to ${roundedPct}%. Falls in 75%–84% condonation zone.`;}
        else{sc="DETAINED";sl="Detained (Below 75%)";bc="fail";cc="st-det";dt=`Exact ${exactDisplay}% → rounded up to ${roundedPct}%. Strictly below 75%.`;}
        return{...s,weightedAtt:wa,weightedCond:wc,exactPct,exactDisplay,roundedPct,statusCode:sc,statusLabel:sl,badgeClass:bc,cardClass:cc,detailText:dt};
      });
    }

    function openAttendanceCalcModal(idx){
      const s=latestConsolidatedSubjects[idx];if(!s)return;
      document.getElementById("modalTitle").textContent=`Attendance Breakdown • ${s.course_code}`;
      let h=`<p style="font-size:13.5px;color:var(--md-sys-color-on-surface-variant);margin-bottom:14px;">Each component's classes are multiplied by its LTPS weight, then weighted attended is divided by weighted conducted.</p>`;
      h+=s.components.map(c=>`<div class="kv-row"><span><strong>${escAttr(c.ltpsName)}</strong> <span style="color:var(--md-sys-color-on-surface-variant);">× ${c.weight}</span></span><strong>${c.attended} / ${c.conducted} (${c.attended*c.weight} / ${c.conducted*c.weight})</strong></div>`).join("");
      h+=`<div class="kv-row" style="border-color:var(--md-sys-color-primary);"><span>Weighted Total</span><strong style="color:var(--md-sys-color-primary);">${s.weightedAtt} / ${s.weightedCond}</strong></div><div class="kv-row" style="border-color:var(--md-status-ok);"><span>Overall Percentage <span style="color:var(--md-sys-color-on-surface-variant);">• ${s.exactDisplay}% rounded up</span></span><strong style="color:var(--md-status-ok);font-size:16px;">${s.roundedPct}%</strong></div>`;
      document.getElementById("modalBody").innerHTML=h;document.getElementById("modal").classList.add("open");
    }

    function renderCondonationPanel(sub){
      const p=document.getElementById("condStatusPanel");
      if(!sub||!sub.length){p.innerHTML=`<div class="m3-stat-card">Fetch attendance records first to check subject condonation status.</div>`;return;}
      p.innerHTML=`<div class="cond-panel"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;"><div><h3 style="color:var(--md-sys-color-on-surface);font-size:15.5px;font-weight:700;">Subject-Wise Condonation &amp; Detention Status (LTPS Weighted)</h3><p style="font-size:12.5px;color:var(--md-sys-color-on-surface-variant);">Weighted classes: <strong>L × 100</strong>, <strong>P × 50</strong>, <strong>S × 25</strong>, <strong>T × 25</strong> • Exact % rounded up</p></div><button class="m3-btn m3-btn-outlined m3-btn-sm" onclick="toggleCondonationPanel()">Hide Panel</button></div><div class="cond-grid">${sub.map((s,idx)=>`<div class="cond-card ${s.cardClass}"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;"><div><div class="mono" style="font-weight:700;color:var(--md-sys-color-primary);font-size:13px;">${escAttr(s.course_code)}</div><div style="font-size:13px;font-weight:600;color:var(--md-sys-color-on-surface);">${escAttr(s.course_desc)}</div></div><div style="text-align:right;"><div style="font-size:21px;font-weight:700;color:${s.roundedPct>85?"var(--md-status-ok)":s.roundedPct===85?"var(--md-status-warn)":s.roundedPct>=75?"var(--md-status-cond)":"var(--md-status-error)"};">${s.roundedPct}%</div><div style="font-size:11px;color:var(--md-sys-color-on-surface-variant);">${s.exactDisplay}%</div></div></div><div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;"><span class="m3-badge ${s.badgeClass}">${escAttr(s.statusLabel)}</span><button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="openAttendanceCalcModal(${idx})">How it's calculated</button></div><div style="font-size:12px;color:var(--md-sys-color-on-surface-variant);">Components: ${s.components.map(c=>`<strong>${c.ltps}</strong> (×${c.weight}): ${c.attended}/${c.conducted} (${c.erpCompPct}%)`).join(" • ")}</div><div style="font-size:12px;color:var(--md-sys-color-on-surface);">${escAttr(s.detailText)}</div></div>`).join("")}</div></div>`;
    }

    async function toggleCondonationPanel(){
      const p=document.getElementById("condStatusPanel"),b=document.getElementById("toggleCondBtn");
      if(!p.classList.contains("hidden")){p.classList.add("hidden");b.classList.remove("m3-btn-tonal");b.classList.add("m3-btn-outlined");return;}
      p.classList.remove("hidden");b.classList.remove("m3-btn-outlined");b.classList.add("m3-btn-tonal");
      closeOtherPanels("condStatusPanel","toggleCondBtn");
      if(!latestAttendanceData)await loadAttendance(false);if(latestAttendanceData)renderCondonationPanel(latestConsolidatedSubjects);
    }

    async function loadAttendance(fresh=false){
      const box=document.getElementById("attContent"),ay=document.getElementById("attAy").value,sem=document.getElementById("attSem").value,k=`attendance:${ay}:${sem}`;
      if(!fresh&&prefetchCache.has(k)&&box.dataset.loadedKey===k)return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has(k))stop=startSmartLoader(box,"Fetching Attendance Register...");
      try{
        const d=await getCachedOrFetch(k,()=>apiCall("/api/attendance",{method:"POST",body:JSON.stringify({academicyear:ay,semesterid:sem})}),fresh);
        if(!isCurrentTermSelection("attAy","attSem",ay,sem)){stop();if(fresh)endGlobalProgress();return;}
        stop();if(fresh)endGlobalProgress();box.dataset.loadedKey=k;latestAttendanceData=d;
        if(!Array.isArray(d.rows)||!d.rows.length){latestConsolidatedSubjects=[];latestAttendanceData=null;box.innerHTML=`<div class="m3-stat-card">No attendance records found for this term.</div>`;renderCalculators();return;}
        const u=computeConsolidatedSubjects(d.rows);latestConsolidatedSubjects=u;
        if(!document.getElementById("condStatusPanel").classList.contains("hidden"))renderCondonationPanel(u);
        box.innerHTML=`<div class="stats-grid"><div class="m3-stat-card"><div class="stat-label">Overall Aggregate</div><div class="stat-val ok">${escAttr(d.overall_pct)}</div></div><div class="m3-stat-card"><div class="stat-label">Total Conducted</div><div class="stat-val">${escAttr(d.total_conducted)}</div></div><div class="m3-stat-card"><div class="stat-label">Total Attended</div><div class="stat-val ok">${escAttr(d.total_attended)}</div></div><div class="m3-stat-card"><div class="stat-label">Total Absent</div><div class="stat-val bad">${escAttr(d.total_absent)}</div></div></div><div class="m3-table-container"><table><thead><tr><th>Code</th><th>Course</th><th>Components</th><th>Cond</th><th>Att</th><th>Abs</th><th>Aggregate</th><th>Condonation</th><th>Register</th></tr></thead><tbody>${u.map((x,idx)=>`<tr><td data-label="Code" class="mono" style="color:var(--md-sys-color-primary);font-weight:700;">${escAttr(x.course_code)}</td><td data-label="Course" style="font-weight:500;">${escAttr(x.course_desc)}</td><td data-label="Components"><div>${x.components.map(c=>`<span class="m3-badge ${c.erpCompPct<75?"fail":c.erpCompPct<=85?"warn":"pass"}" style="margin:2px 4px 2px 0;">${c.ltps}: ${c.erpCompPct}% (${c.attended}/${c.conducted})</span>`).join("")}</div></td><td data-label="Conducted">${x.total_conducted}</td><td data-label="Attended" style="color:var(--md-status-ok);font-weight:700;">${x.total_attended}</td><td data-label="Absent" style="color:var(--md-status-error);font-weight:700;">${x.total_absent}</td><td data-label="Aggregate"><span class="m3-badge ${x.badgeClass}" style="font-size:13px;" title="Exact: ${x.exactDisplay}% (${x.weightedAtt}/${x.weightedCond})">${x.roundedPct}%</span> <span style="font-size:11.5px;color:var(--md-sys-color-on-surface-variant);">(${x.exactDisplay}%)</span></td><td data-label="Condonation"><span class="m3-badge ${x.badgeClass}">${escAttr(x.statusLabel)}</span></td><td data-label="Register"><div style="display:flex;flex-wrap:wrap;gap:4px;justify-content:flex-end;"><button class="m3-btn m3-btn-outlined m3-btn-sm" onclick="openAttendanceCalcModal(${idx})">Calc</button>${x.components.filter(c=>c.reg_href).map(c=>`<button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="openBreakdown('${escJs(c.reg_href)}','${escJs(x.course_code+" ("+c.ltps+")")}')">${c.ltps} Reg</button>`).join("")}</div></td></tr>`).join("")}</tbody></table></div>`;
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadAttendance(false)",fresh);}
      renderCalculators();
    }

   async function loadTimetable(fresh=false){
      const box=document.getElementById("ttContent"),ay=document.getElementById("ttAy").value,sem=document.getElementById("ttSem").value,k=`timetable:${ay}:${sem}`;
      if(!fresh&&prefetchCache.has(k)&&box.dataset.loadedKey===k)return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has(k))stop=startSmartLoader(box,"Fetching Academic Timetable...");
      try{
        await ensureFacultyCacheLoaded();
        const d=await getCachedOrFetch(k,()=>apiCall(`/api/timetable?academicyear=${ay}&semesterid=${sem}`),fresh);
        if(!isCurrentTermSelection("ttAy","ttSem",ay,sem)){stop();if(fresh)endGlobalProgress();return;}
        stop();if(fresh)endGlobalProgress();box.dataset.loadedKey=k;latestTimetableData=d;
        const days=Array.isArray(d.days)?d.days:[];
        const suppliedPeriods=Array.isArray(d.periods)?d.periods:[];
        const slotCount=days.reduce((largest,day)=>Math.max(largest,Array.isArray(day?.slots)?day.slots.length:0),0);
        const periods=suppliedPeriods.length?suppliedPeriods:Array.from({length:slotCount},(_,index)=>index+1);
        const hasClasses=days.some(day=>Array.isArray(day?.slots)&&day.slots.some(slot=>slot&&!slot.empty&&slot.code));
        if(!days.length||!hasClasses){box.innerHTML=`<div class="m3-stat-card">No timetable found for this term.</div>`;return;}
        const headCols=periods.map(p=>{
          const tm=PERIOD_TIMINGS[Number(p)];
          return `<th>P${escAttr(p)}${tm?`<span class="tt-period-time">${tm.start}–${tm.end}</span>`:""}</th>`;
        }).join("");
        const desktopRows=days.map(day=>`<tr><th scope="row" class="tt-day-label">${escAttr(day.day||"Day")}</th>${periods.map((period,index)=>{
          const slot=Array.isArray(day.slots)?day.slots[index]:null;
          if(!slot||slot.empty||!slot.code)return `<td class="tt-empty-cell"><span>—</span></td>`;
          const faculty=getFacultyForSlot(slot.code,slot.ltps),courseName=getCourseNameForCode(slot.code);
          const slotType=String(slot.ltps||"").replace(/[^a-z]/gi,"")||"L";
          return `<td><div class="slot-card slot-${escAttr(slotType)}"><strong class="tt-slot-code mono">${escAttr(slot.code)}${slot.ltps?` [${escAttr(slot.ltps)}]`:""}</strong>${courseName?`<div class="tt-course-name">${escAttr(courseName)}</div>`:""}<div class="tt-slot-meta">${slot.section?`<span>${escAttr(slot.section)}</span>`:""}${slot.room?`<span class="tt-room">${escAttr(slot.room)}</span>`:""}</div>${faculty?`<div class="tt-faculty">${escAttr(faculty)}</div>`:""}</div></td>`;
        }).join("")}</tr>`).join("");
        box.innerHTML=`<div class="tt-responsive-view"><div class="tt-grid-hint"><span class="material-symbols-rounded" aria-hidden="true">calendar_view_week</span><span>Weekly timetable · swipe sideways on smaller screens to see all periods</span></div><div class="m3-table-container keep-grid" role="region" aria-label="Weekly timetable" tabindex="0"><table><thead><tr><th class="tt-day-label">Day</th>${headCols}</tr></thead><tbody>${desktopRows}</tbody></table></div></div>`;
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadTimetable(false)",fresh);}
    }
    async function loadSeating(fresh=false){
      const box=document.getElementById("seatingContent");if(!fresh&&prefetchCache.has("seating")&&box.dataset.loadedKey==="seating")return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has("seating"))stop=startSmartLoader(box,"Fetching Exam Seating Plan...");
      try{
        const d=await getCachedOrFetch("seating",()=>apiCall("/api/seating"),fresh);
        stop();if(fresh)endGlobalProgress();box.dataset.loadedKey="seating";
        if(!Array.isArray(d.items)||!d.items.length){box.innerHTML=`<div class="m3-stat-card">No seating allotment found. ${escAttr(Array.isArray(d.notices)?d.notices.join(" "):"")}</div>`;return;}
        box.innerHTML=`<div class="m3-table-container"><table><thead><tr><th>#</th><th>Date</th><th>Exam Type</th><th>Slot</th><th>Course</th><th>Room No</th><th>Ref ID</th></tr></thead><tbody>${d.items.map(i=>`<tr><td data-label="#">${escAttr(i.index)}</td><td data-label="Date">${escAttr(i.exam_date)}</td><td data-label="Exam Type">${escAttr(i.exam_type)}</td><td data-label="Slot">${escAttr(i.exam_slot)}</td><td data-label="Course" class="mono" style="color:var(--md-sys-color-primary);font-weight:600;">${escAttr(i.course_code)}</td><td data-label="Room No"><span class="m3-badge pass">${escAttr(i.room_no)}</span></td><td data-label="Ref ID">${escAttr(i.ref_id)}</td></tr>`).join("")}</tbody></table></div>`;
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadSeating(false)",fresh);}
    }

    async function loadFeeDues(fresh=false){
      const box=document.getElementById("feeDuesContent");if(!fresh&&prefetchCache.has("feedues")&&box.dataset.loadedKey==="feedues")return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has("feedues"))stop=startSmartLoader(box,"Fetching Fee Structure & Dues...");
      try{
        const d=await getCachedOrFetch("feedues",()=>apiCall("/api/feedues"),fresh);
        stop();if(fresh)endGlobalProgress();box.dataset.loadedKey="feedues";
        let h="";const consolidated=d.consolidate_row&&typeof d.consolidate_row==="object"?d.consolidate_row:{};if(Object.keys(consolidated).length)h+=`<div class="stats-grid">${Object.entries(consolidated).map(([k,v])=>`<div class="m3-stat-card"><div class="stat-label">${escAttr(k)}</div><div class="stat-val">${escAttr(v)}</div></div>`).join("")}</div>`;
        for(const s of (Array.isArray(d.sections)?d.sections:[]))h+=`<h3 style="color:var(--md-sys-color-on-surface);margin:16px 0 10px;font-size:15.5px;font-weight:700;">${escAttr(s.title)}</h3><div class="m3-table-container"><table><thead><tr>${(Array.isArray(s.headers)?s.headers:[]).map(x=>`<th>${escAttr(x)}</th>`).join("")}</tr></thead><tbody>${(Array.isArray(s.rows)?s.rows:[]).map(r=>`<tr>${(Array.isArray(s.headers)?s.headers:[]).map(x=>`<td data-label="${escAttr(x)}">${escAttr(r.columns?.[x]||"")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
        box.innerHTML=h||`<div class="m3-stat-card">No fee due records found. ${escAttr(Array.isArray(d.notices)?d.notices.join(" "):"")}</div>`;
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadFeeDues(false)",fresh);}
    }
async function loadFeeOrders(fresh=false){
  const box=document.getElementById("feeOrdersContent");if(!fresh&&prefetchCache.has("feeorders")&&box.dataset.loadedKey==="feeorders")return;
  let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has("feeorders"))stop=startSmartLoader(box,"Fetching Fee Orders History...");
  try{
    const d=await getCachedOrFetch("feeorders",()=>apiCall("/api/feeorders"),fresh);
    stop();if(fresh)endGlobalProgress();box.dataset.loadedKey="feeorders";
    const orders=Array.isArray(d.orders)?d.orders:[];
    if(!orders.length){box.innerHTML=`<div class="m3-stat-card">No fee orders found.</div>`;return;}

    const parseAmt=v=>{
      const m=String(v||"").replace(/,/g,"").match(/-?\d+(?:\.\d+)?/);
      return m?parseFloat(m[0]):0;
    };
    const fmtAmt=n=>Number(n||0).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
    const isSuccess=o=>/\b(?:success|successful)\b/i.test(String(o.status||""))&&!/\b(?:not|failed|failure|pending|cancelled|canceled|rejected)\b/i.test(String(o.status||""));

    const successful=orders.filter(isSuccess);
    const otherCount=orders.length-successful.length;

    const currencyTotals=new Map();
    const byType=new Map();
    for(const o of successful){
      const cur=String(o.currency||"INR").trim().toUpperCase();
      const amt=parseAmt(o.amount);
      currencyTotals.set(cur,(currencyTotals.get(cur)||0)+amt);

      const type=String(o.fee_type||"Other").trim();
      const tKey=`${cur}|||${type}`;
      if(!byType.has(tKey))byType.set(tKey,{cur,type,count:0,total:0});
      const b=byType.get(tKey);
      b.count+=1;
      b.total+=amt;
    }

    const totalText=currencyTotals.size
      ? Array.from(currencyTotals.entries()).map(([cur,sum])=>`${cur} ${fmtAmt(sum)}`).join(" + ")
      : "0.00";

    let summaryHtml=`<div class="stats-grid" style="margin-bottom:14px;">
      <div class="m3-stat-card">
        <div class="stat-label">Total Fee Paid (Success Only)</div>
        <div class="stat-val ok" style="font-size:20px;">${escAttr(totalText)}</div>
      </div>
      <div class="m3-stat-card">
        <div class="stat-label">Successful Payments</div>
        <div class="stat-val">${successful.length}</div>
      </div>
      <div class="m3-stat-card">
        <div class="stat-label">Other / Pending / Failed</div>
        <div class="stat-val">${otherCount}</div>
      </div>
      <div class="m3-stat-card">
        <div class="stat-label">Total Orders</div>
        <div class="stat-val">${orders.length}</div>
      </div>
    </div>`;

    if(byType.size){
      const typeRows=Array.from(byType.values()).sort((a,b)=>b.total-a.total).map(b=>
        `<div class="kv-row" style="margin:0;padding:8px 12px;">
          <span><strong>${escAttr(b.type)}</strong> <span style="color:var(--md-sys-color-on-surface-variant);font-size:12px;">(${b.count} payment${b.count===1?"":"s"})</span></span>
          <strong style="color:var(--md-status-ok);">${escAttr(b.cur)} ${fmtAmt(b.total)}</strong>
        </div>`
      ).join("");
      summaryHtml+=`<div class="m3-sem-card" style="gap:6px;margin-bottom:16px;">
        <div style="color:var(--md-sys-color-primary);font-weight:700;font-size:13.5px;">Paid Breakdown by Fee Type</div>
        ${typeRows}
      </div>`;
    }

    box.innerHTML=summaryHtml+`<div class="m3-table-container"><table><thead><tr><th>Order No</th><th>AY / Sem</th><th>Fee Type</th><th>Description</th><th>Amount</th><th>Date</th><th>Status</th></tr></thead><tbody>${orders.map(o=>`<tr><td data-label="Order No" class="mono" style="color:var(--md-sys-color-primary);font-weight:600;">${escAttr(o.order_no)}</td><td data-label="AY / Sem">${escAttr(o.academic_year)} (${escAttr(o.semester)})</td><td data-label="Fee Type">${escAttr(o.fee_type)}</td><td data-label="Description">${escAttr(o.fee_desc)}</td><td data-label="Amount"><strong>${escAttr(o.currency)} ${escAttr(o.amount)}</strong></td><td data-label="Date">${escAttr(o.date)}</td><td data-label="Status"><span class="m3-badge ${isSuccess(o)?"pass":"warn"}">${escAttr(o.status)}</span></td></tr>`).join("")}</tbody></table></div>`;
  }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadFeeOrders(false)",fresh);}
}
async function loadProfile(fresh=false){
  const box=document.getElementById("profileContent");
  if(!fresh&&prefetchCache.has("profile")&&box.dataset.loadedKey==="profile")return;
  let stop=()=>{};
  if(fresh)beginGlobalProgress();
  else if(!prefetchCache.has("profile"))stop=startSmartLoader(box,"Fetching Student Profile...");
  try{
    const d=await getCachedOrFetch("profile",()=>apiCall("/api/profile"),fresh);
    stop();if(fresh)endGlobalProgress();
    box.dataset.loadedKey="profile";

    const profileName=String(d.name||""),tabs=Array.isArray(d.tabs)?d.tabs:[],details=Array.isArray(d.details)?d.details:[];
    const initials=(profileName||"KL").split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0].toUpperCase()).join("")||"KL";
    if(d.name)document.getElementById("studentHeader").textContent=d.name;
if(d.university_id)document.getElementById("studentSub").innerHTML=`${escAttr(d.university_id)} • <strong>Made by Bhargav</strong>`;
document.getElementById("studentAvatar").textContent=initials;
    const coursesTab=tabs.find(t=>String(t?.label||"").trim().toLowerCase()==="courses");
    let h="";
    if(d.name||d.university_id){
      h+=`<div class="m3-top-app-bar" style="margin-bottom:16px;"><div class="student-identity"><div class="student-avatar">${escAttr(initials)}</div><div><div class="student-name">${escAttr(d.name||"Student Profile")}</div><div class="student-meta mono">University ID: ${escAttr(d.university_id||"—")}</div></div></div></div>`;
    }
    if(details.length){
      h+=details.map(r=>`<div class="kv-row"><span style="color:var(--md-sys-color-on-surface-variant);">${escAttr(r.label)}</span><strong style="text-align:right;max-width:65%;word-break:break-word;">${escAttr(r.value)}</strong></div>`).join("");
    }
    if(tabs.length){
      h+=`<h3 style="color:var(--md-sys-color-on-surface);margin:18px 0 10px;font-size:15px;font-weight:700;">More Profile Sections</h3><div style="display:flex;flex-wrap:wrap;gap:8px;">${tabs.map(t=>`<button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="openBreakdown('${escJs(t.href)}','${escJs(t.label)}')">${escAttr(t.label)}</button>`).join("")}</div>`;
    }
    if(coursesTab){
      h+=`<h3 style="color:var(--md-sys-color-on-surface);margin:20px 0 10px;font-size:15px;font-weight:700;">Registered Courses Summary</h3><div id="profileCoursesSummary"></div>`;
    }
    box.innerHTML=h||`<div class="m3-stat-card">No profile details found.</div>`;

    if(coursesTab){
      const sumBox=document.getElementById("profileCoursesSummary");
      const ck=`breakdown:${coursesTab.href}`;
      if(fresh)prefetchCache.delete(ck);
      if(sumBox){
        if(!prefetchCache.has(ck)){
          sumBox.innerHTML=`<div class="m3-loading-surface" style="padding:12px 14px;"><div style="font-size:13px;font-weight:600;color:var(--md-sys-color-primary);margin-bottom:8px;">Loading registered courses summary...</div>${renderLinearProgressMarkup()}</div>`;
        }
        try{
          const cd=await getCachedOrFetch(ck,()=>apiCall(`/api/breakdown?path=${encodeURIComponent(coursesTab.href)}`),false);
          const html=(cd.table_rows&&cd.table_rows.length&&Array.isArray(cd.headers))?buildCoursesSummaryHtml(cd.headers,cd.table_rows):"";
          sumBox.innerHTML=html||`<div class="m3-stat-card">No registered courses summary available.</div>`;
        }catch(ce){
          sumBox.innerHTML=`<div class="m3-stat-card" style="font-size:13px;color:var(--md-sys-color-on-surface-variant);">Could not load courses summary automatically. Tap <strong>Courses</strong> above to retry.</div>`;
        }
      }
    }
  }catch(e){
    stop();if(fresh)endGlobalProgress();
    handleLoadFailure(box,e,"loadProfile(false)",fresh);
  }
}

    async function loadHandouts(fresh=false){
      const box=document.getElementById("hoContent"),ay=document.getElementById("hoAy").value,sem=document.getElementById("hoSem").value,k=`handouts:${ay}:${sem}`;
      if(!fresh&&prefetchCache.has(k)&&box.dataset.loadedKey===k)return;
      let stop=()=>{};if(fresh)beginGlobalProgress();else if(!prefetchCache.has(k))stop=startSmartLoader(box,"Fetching Course Handouts...");
      try{
        const d=await getCachedOrFetch(k,()=>apiCall("/api/handouts",{method:"POST",body:JSON.stringify({academicyear:ay,semester:sem})}),fresh);
        if(!isCurrentTermSelection("hoAy","hoSem",ay,sem)){stop();if(fresh)endGlobalProgress();return;}
        stop();if(fresh)endGlobalProgress();box.dataset.loadedKey=k;
        if(!Array.isArray(d.courses)||!d.courses.length){box.innerHTML=`<div class="m3-stat-card">No course handouts found. ${escAttr(Array.isArray(d.notices)?d.notices.join(" "):"")}</div>`;return;}
        box.innerHTML=`<div class="m3-table-container"><table><thead><tr><th>#</th><th>Code</th><th>Course Name</th><th>Year / Sem</th><th>Department</th><th>Handout</th></tr></thead><tbody>${d.courses.map(c=>`<tr><td data-label="#">${escAttr(c.index)}</td><td data-label="Code" class="mono" style="color:var(--md-sys-color-primary);font-weight:600;">${escAttr(c.course_code)}</td><td data-label="Course Name" style="font-weight:500;">${escAttr(c.course_desc)}</td><td data-label="Year / Sem">${escAttr(c.offering_year)} (${escAttr(c.semester)})</td><td data-label="Department">${escAttr(c.offered_by)}</td><td data-label="Handout">${c.view_href?`<button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="openBreakdown('${escJs(c.view_href)}','${escJs(c.course_code)}')">View Handout</button>`:"—"}</td></tr>`).join("")}</tbody></table></div>`;
      }catch(e){stop();if(fresh)endGlobalProgress();handleLoadFailure(box,e,"loadHandouts(false)",fresh);}
    }

    function copyFullSyllabus(){if(!currentHandoutData)return;const r=(currentHandoutData.rows||[]).find(x=>x.label.toLowerCase().includes("syllabus")),t=currentHandoutData.syllabus||(r?r.value:"");if(t)navigator.clipboard.writeText(t).then(()=>showToast("Full Syllabus copied to clipboard!"));else showToast("No syllabus text available for this course.",true);}
    function toggleCoSelector(){const p=document.getElementById("coPickerBox");if(p)p.classList.toggle("hidden");}
    function toggleCoSelection(c){if(selectedCos.has(c))selectedCos.delete(c);else selectedCos.add(c);document.querySelectorAll(".co-btn[data-co]").forEach(b=>b.classList.toggle("selected",selectedCos.has(b.dataset.co)));updateSelectedTopicsPreview();}
    function selectAllCos(l){if(selectedCos.size===l.length)selectedCos.clear();else l.forEach(c=>selectedCos.add(c));document.querySelectorAll(".co-btn[data-co]").forEach(b=>b.classList.toggle("selected",selectedCos.has(b.dataset.co)));updateSelectedTopicsPreview();}
    function getFilteredDeliveryRows(){return(!currentHandoutData||!currentHandoutData.delivery_rows||selectedCos.size===0)?[]:currentHandoutData.delivery_rows.filter(r=>selectedCos.has((r[1]||"").trim().toUpperCase()));}
    function updateSelectedTopicsPreview(){
      const p=document.getElementById("selectedTopicsPreview"),b=document.getElementById("copySelectedCosBtn");if(!p||!b)return;
      const m=getFilteredDeliveryRows(),s=Array.from(selectedCos).sort((a,x)=>Number(a.slice(2))-Number(x.slice(2)));
      if(s.length===0){p.innerHTML=`<span style="color:var(--md-sys-color-on-surface-variant);">Select one or more COs above (e.g. CO1, CO2) to preview and copy their topics.</span>`;b.textContent="Copy Selected Topics (0)";b.disabled=true;return;}
      b.disabled=false;b.textContent=`Copy Selected Topics (${s.join(", ")} • ${m.length})`;
      if(!m.length){p.innerHTML=`<span style="color:var(--md-status-warn);">No lecture delivery rows matched ${escAttr(s.join(", "))}.</span>`;return;}
      p.innerHTML=m.map(r=>`<div style="padding:5px 0;border-bottom:1px solid var(--md-sys-color-outline-variant);"><span class="mono" style="color:var(--md-sys-color-primary);font-weight:700;">[S${escAttr(r[0])} • ${escAttr(r[1])}]</span> <span>${escAttr(r[3])}</span></div>`).join("");
    }
    function copySelectedCoTopics(){const m=getFilteredDeliveryRows(),s=Array.from(selectedCos).sort((a,x)=>Number(a.slice(2))-Number(x.slice(2)));if(!m.length){showToast("Select at least one CO with available topics first.",true);return;}const l=m.map(r=>`Session ${(r[0]||"").trim()} [${(r[1]||"").trim()}]: ${(r[3]||"").trim()}`);navigator.clipboard.writeText(`${currentHandoutData.title} — Topics (${s.join(", ")}):\n\n${l.join("\n")}`).then(()=>showToast(`Copied ${m.length} topics for ${s.join(", ")} to clipboard!`));}
function buildCoursesSummaryHtml(headers, rows) {
  saveFacultyFromCoursesTable(headers, rows);
  const idx = name => headers.findIndex(h => h.trim().toUpperCase() === name);
  const yearI = idx("YEAR");
  const ayI = idx("ACADEMICYEAR");
  const semI = idx("SEMESTER");
  const codeI = idx("COURSECODE");
  const descI = idx("COURSEDESC");
  const ltpsI = idx("LTPS");
  const secI = idx("SECTION");
  const facI = idx("FACULTYNAME");

  if (codeI < 0 || ayI < 0 || semI < 0) return "";

  const uniqueCourses = new Set();
  const uniqueYears = new Set();
  const groups = new Map();

  for (const r of rows) {
    const year = yearI >= 0 ? (r[yearI] || "").trim() : "";
    const ay = (r[ayI] || "").trim();
    const sem = (r[semI] || "").trim();
    const code = (r[codeI] || "").trim();
    const desc = descI >= 0 ? (r[descI] || "").trim() : "";
    const ltps = ltpsI >= 0 ? (r[ltpsI] || "").trim() : "";
    const sec = secI >= 0 ? (r[secI] || "").trim() : "";
    const fac = facI >= 0 ? (r[facI] || "").replace(/\s+/g, " ").trim() : "";
    if (!code) continue;

    uniqueCourses.add(code);
    if (year) uniqueYears.add(`Year ${year}`);

    const gKey = `${ay}|||${sem}|||${year}`;
    if (!groups.has(gKey)) {
      groups.set(gKey, { year, ay, sem, courses: new Map() });
    }
    const g = groups.get(gKey);
    if (!g.courses.has(code)) {
      g.courses.set(code, { code, desc, ltps: new Set(), sections: new Set(), faculty: new Map() });
    }
    const c = g.courses.get(code);
    if (ltps) c.ltps.add(ltps);
    if (sec) c.sections.add(sec);
    if (fac) {
      if (!c.faculty.has(fac)) c.faculty.set(fac, new Set());
      if (ltps) c.faculty.get(fac).add(ltps);
    }
  }

  const semRank = s => {
    const l = s.toLowerCase();
    if (l.includes("summer") || l.includes("term3")) return 3;
    if (l.includes("even")) return 2;
    if (l.includes("odd")) return 1;
    return 0;
  };
  const sortedGroups = Array.from(groups.values()).sort((a, b) => {
    if (b.ay !== a.ay) return b.ay.localeCompare(a.ay);
    return semRank(b.sem) - semRank(a.sem);
  });

  const statsHtml = `
    <div class="stats-grid" style="margin-bottom:14px;">
      <div class="m3-stat-card">
        <div class="stat-label">Unique Courses</div>
        <div class="stat-val ok">${uniqueCourses.size}</div>
      </div>
      <div class="m3-stat-card">
        <div class="stat-label">Total LTPS Entries</div>
        <div class="stat-val">${rows.length}</div>
      </div>
      <div class="m3-stat-card">
        <div class="stat-label">Semesters</div>
        <div class="stat-val">${sortedGroups.length}</div>
      </div>
      <div class="m3-stat-card">
        <div class="stat-label">Years Covered</div>
        <div class="stat-val" style="font-size:17px;">${escAttr(Array.from(uniqueYears).sort().join(", ") || "—")}</div>
      </div>
    </div>`;

  const groupCards = sortedGroups.map(g => {
    const list = Array.from(g.courses.values()).map(c => {
      const meta = [
        c.ltps.size ? Array.from(c.ltps).join(", ") : "",
        c.sections.size ? Array.from(c.sections).join(", ") : ""
      ].filter(Boolean).join(" • ");

      const facText = Array.from(c.faculty.entries())
        .map(([name, ltpsSet]) => ltpsSet.size ? `${name} (${Array.from(ltpsSet).join(", ")})` : name)
        .join(" • ");

      return `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:7px 0;border-bottom:1px solid var(--md-sys-color-outline-variant);font-size:12.5px;">
        <div style="min-width:0;">
          <div>
            <span class="mono" style="color:var(--md-sys-color-primary);font-weight:700;">${escAttr(c.code)}</span>
            <span style="color:var(--md-sys-color-on-surface);"> — ${escAttr(c.desc)}</span>
          </div>
          ${facText ? `<div style="font-size:11.5px;color:var(--md-sys-color-on-surface-variant);margin-top:2px;">Faculty: ${escAttr(facText)}</div>` : ""}
        </div>
        ${meta ? `<span class="m3-badge pass" style="flex-shrink:0;">${escAttr(meta)}</span>` : ""}
      </div>`;
    }).join("");

    return `<div class="m3-sem-card" style="gap:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="color:var(--md-sys-color-primary);font-size:13.5px;">
          ${g.year ? `Year ${escAttr(g.year)} • ` : ""}${escAttr(g.ay)} • ${escAttr(g.sem)}
        </strong>
        <span class="m3-badge warn">${g.courses.size} course${g.courses.size === 1 ? "" : "s"}</span>
      </div>
      <div>${list}</div>
    </div>`;
  }).join("");

  return `${statsHtml}<div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">${groupCards}</div>`;
}
    async function openBreakdown(path,title){
      const m=document.getElementById("modal"),b=document.getElementById("modalBody");document.getElementById("modalTitle").textContent=title;m.classList.add("open");currentHandoutData=null;selectedCos.clear();
      const k=`breakdown:${path}`,stop=prefetchCache.has(k)?()=>{}:startSmartLoader(b,"Fetching Detailed Breakdown...");
      try{
        const d=await getCachedOrFetch(k,()=>apiCall(`/api/breakdown?path=${encodeURIComponent(path)}`),false);
        stop();currentHandoutData=d;if(d.title&&d.title!=="Evaluation Details")document.getElementById("modalTitle").textContent=d.title;
        let h="";
        if(d.mode==="handout"){
          const s=new Set(),add=v=>{const c=(v||"").trim().toUpperCase();if(/^CO\d+$/i.test(c))s.add(c);};
          (d.table_rows||[]).forEach(r=>add(r[0]));(d.delivery_rows||[]).forEach(r=>add(r[1]));
          const cos=Array.from(s).sort((x,y)=>Number(x.slice(2))-Number(y.slice(2)));
          h+=`<div class="handout-actions"><button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" onclick="copyFullSyllabus()"><span class="material-symbols-rounded" style="font-size:16px;">content_copy</span>1. Copy Full Syllabus</button><button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" onclick="toggleCoSelector()"><span class="material-symbols-rounded" style="font-size:16px;">checklist</span>2. Copy Lecture Delivery Plan</button><div id="coPickerBox" class="co-picker hidden"><div class="co-chips-row"><span style="font-size:12px;color:var(--md-sys-color-on-surface-variant);font-weight:600;">Select COs:</span>${cos.length?cos.map(x=>`<button type="button" class="co-btn" data-co="${escAttr(x)}" onclick="toggleCoSelection('${escJs(x)}')">${escAttr(x)}</button>`).join(""):`<span style="font-size:12px;color:var(--md-status-warn);">No CO rows found</span>`}${cos.length?`<button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" onclick='selectAllCos(${JSON.stringify(cos)})'>Toggle All</button>`:""}<button type="button" class="m3-btn m3-btn-filled m3-btn-sm" id="copySelectedCosBtn" disabled onclick="copySelectedCoTopics()">Copy Selected Topics (0)</button></div><div class="topic-preview-box" id="selectedTopicsPreview"><span style="color:var(--md-sys-color-on-surface-variant);">Select one or more COs above (e.g. CO1, CO2) to preview and copy their topics.</span></div></div></div>`;
        }
        if(d.rows&&d.rows.length)h+=d.rows.filter(r=>r.label!=="University ID"&&r.label!=="Sname").map(r=>`<div class="kv-row"><span style="color:var(--md-sys-color-on-surface-variant);">${escAttr(r.label)}</span><strong style="text-align:right;max-width:65%;">${escAttr(r.value)}</strong></div>`).join("");
        if(Array.isArray(d.table_rows)&&d.table_rows.length&&Array.isArray(d.headers)){h+=buildCoursesSummaryHtml(d.headers,d.table_rows);}
        if(Array.isArray(d.table_rows)&&d.table_rows.length&&Array.isArray(d.headers))h+=`<h4 style="color:var(--md-sys-color-primary);margin:16px 0 8px;font-size:14.5px;">${d.mode==="handout"?"Course Outcomes (CO)":"Details"}</h4><div class="m3-table-container"><table><thead><tr>${d.headers.map(x=>`<th>${escAttr(x)}</th>`).join("")}</tr></thead><tbody>${d.table_rows.map(r=>`<tr>${r.map((x,i)=>`<td data-label="${escAttr(d.headers[i]||"")}">${escAttr(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
        if(Array.isArray(d.delivery_rows)&&d.delivery_rows.length&&Array.isArray(d.delivery_headers))h+=`<h4 style="color:var(--md-sys-color-primary);margin:16px 0 8px;font-size:14.5px;">Lecture Delivery Plan</h4><div class="m3-table-container"><table><thead><tr>${d.delivery_headers.map(x=>`<th>${escAttr(x)}</th>`).join("")}</tr></thead><tbody>${d.delivery_rows.map(r=>`<tr>${r.map((x,i)=>`<td data-label="${escAttr(d.delivery_headers[i]||"")}">${escAttr(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
        b.innerHTML=h||`<p style="color:var(--md-sys-color-on-surface-variant);">No details found.</p>`;
      }catch(e){stop();renderErrorCard(b,e,`openBreakdown('${escJs(path)}','${escJs(title)}')`);}
    }
    function closeModal(){document.getElementById("modal").classList.remove("open");}

    /* ===== BUNK CALCULATOR + MULTI-CALCULATOR (added; existing logic above is unchanged) =====
       Weights per component: L x100, P x50, S x25, T x25 (same weights ERP uses in computeConsolidatedSubjects).
       Bunking a class: conducted +1, attended +0. Attending: conducted +1, attended +1. */
    const CALC_WEIGHTS={L:100,P:50,S:25,T:25};
    const CALC_NAMES={L:"Lecture",P:"Practical",S:"Skill",T:"Tutorial"};
    const CALC_ORDER=["L","P","S","T"];
    let bunkState={};            // course_code -> {L:n,P:n,S:n,T:n} classes to bunk
    let multiSteps=[{action:"bunk",comp:"L"},{action:"bunk",comp:"P"},{action:"attend",comp:"S"}];
    let multiRepeats=1, multiTarget="all", multiSafeMsg="";

    function calcStatusOf(pct){
      const r=Math.ceil(pct-1e-9);
      if(r>85)return{code:"SAFE",label:"Safe",cls:"is-safe",badge:"pass"};
      if(r===85)return{code:"RISK",label:"At Risk of Condonation",cls:"is-risk",badge:"warn"};
      if(r>=75)return{code:"CONDONATION",label:"Condonation — Need to Pay",cls:"is-cond",badge:"cond"};
      return{code:"DETAINED",label:"Detained (Below 75%)",cls:"is-det",badge:"fail"};
    }
    function projectSubject(s,bunkByComp,attendByComp){
      let wa=s.weightedAtt,wc=s.weightedCond;
      for(const c of s.components){
        const bunk=(bunkByComp&&bunkByComp[c.ltps])||0, att=(attendByComp&&attendByComp[c.ltps])||0;
        wc+=(bunk+att)*c.weight; wa+=att*c.weight;
      }
      const pct=wc>0?(wa/wc)*100:0;
      return{wa:wa,wc:wc,pct:pct,rounded:wc>0?Math.ceil(pct-1e-9):0};
    }
    function calcBar(pct){
      const w=Math.max(0,Math.min(100,pct));
      return `<div class="calc-bar"><div class="calc-bar-fill" style="width:${w.toFixed(1)}%"></div></div><div class="calc-scale"><span>0%</span><span>75% condonation</span><span>85% risk line</span><span>100%</span></div>`;
    }
    function calcEmpty(icon,text){
      return `<div class="calc-panel"><div class="calc-head"><div><div class="calc-title"><span class="material-symbols-rounded" style="color:var(--md-sys-color-primary);">${icon}</span>${text.title}</div><p class="calc-sub">${text.sub}</p></div></div></div>`;
    }

    /* ---------- Bunk Calculator ---------- */
    function closeOtherPanels(exceptId,exceptBtnId){
      const panels=[["condStatusPanel","toggleCondBtn"],["bunkCalcPanel","toggleBunkBtn"],["multiCalcPanel","toggleMultiBtn"]];
      for(const [pid,bid] of panels){ if(pid===exceptId)continue; const pp=document.getElementById(pid); if(pp)pp.classList.add("hidden"); const bb=document.getElementById(bid); if(bb){bb.classList.remove("m3-btn-tonal");bb.classList.add("m3-btn-outlined");} }
    }
    function toggleBunkCalculator(){
      const p=document.getElementById("bunkCalcPanel"),b=document.getElementById("toggleBunkBtn");
      const show=p.classList.contains("hidden");
      if(show)closeOtherPanels("bunkCalcPanel","toggleBunkBtn");
      p.classList.toggle("hidden",!show);
      if(b){b.classList.toggle("m3-btn-tonal",show);b.classList.toggle("m3-btn-outlined",!show);}
      if(show)renderBunkCalculator();
    }
    function bunkOptions(comp,current){
      const max=Math.min(80,Math.max(20,(comp.conducted||0)+20));
      let h="";
      for(let i=0;i<=max;i++)h+=`<option value="${i}"${i===current?" selected":""}>${i}</option>`;
      return h;
    }
    function renderBunkCalculator(){
      const p=document.getElementById("bunkCalcPanel");if(!p)return;
      const subs=latestConsolidatedSubjects||[];
      if(!subs.length){p.innerHTML=calcEmpty("event_busy",{title:"Bunk Calculator",sub:"Fetch attendance first. Then open this calculator to plan how many Lecture, Practical or Skill classes you can bunk."});return;}
      // drop state for subjects that no longer exist
      const codes=new Set(subs.map(s=>s.course_code));
      Object.keys(bunkState).forEach(k=>{if(!codes.has(k))delete bunkState[k];});
      let safeN=0,riskN=0;
      const cards=subs.map(s=>{
        if(!bunkState[s.course_code])bunkState[s.course_code]={};
        const sel=bunkState[s.course_code];
        const proj=projectSubject(s,sel,null),st=calcStatusOf(proj.pct);
        if(st.cls==="is-safe")safeN++; else if(st.cls==="is-risk")riskN++;
        const bunkText=CALC_ORDER.filter(k=>sel[k]).map(k=>`${sel[k]} ${CALC_NAMES[k]||k}`).join(", ")||"no classes";
        const rows=s.components.map(c=>{
          const cur=sel[c.ltps]||0;
          return `<div class="bunk-row"><div><div class="comp-name">${escAttr(c.ltpsName)} (${escAttr(c.ltps)}) <span class="m3-badge warn" style="font-size:10.5px;">×${c.weight}</span></div><div class="comp-meta">Attended ${c.attended} / Conducted ${c.conducted} (${c.erpCompPct}%)</div></div><label class="calc-note">Bunk<select class="m3-select bunk-select" data-bunk-code="${escAttr(s.course_code)}" data-bunk-comp="${escAttr(c.ltps)}" onchange="onBunkSelectChange(this)">${bunkOptions(c,cur)}</select></label></div>`;
        }).join("");
        return `<div class="calc-card ${st.cls}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;"><div><div class="calc-code">${escAttr(s.course_code)}</div><div class="calc-name">${escAttr(s.course_desc)}</div></div><span class="m3-badge ${s.badgeClass}">Now ${s.roundedPct}%</span></div>
          ${rows}
          <div class="calc-pct-row"><div><span class="calc-pct">${proj.rounded}%</span> <span class="calc-exact">exact ${proj.pct.toFixed(2)}% (${proj.wa}/${proj.wc} weighted)</span></div><span class="calc-status">${st.label}</span></div>
          ${calcBar(proj.pct)}
          <div class="calc-note">If you bunk <strong>${escAttr(bunkText)}</strong>, you stay at <strong>${proj.rounded}%</strong>.</div>
          <div class="calc-actions"><button class="m3-btn m3-btn-outlined m3-btn-sm" onclick="autoMaxSafeBunk('${escJs(s.course_code)}')"><span class="material-symbols-rounded" style="font-size:15px;">shield</span>Max safe bunk</button><button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="resetBunkSubject('${escJs(s.course_code)}')"><span class="material-symbols-rounded" style="font-size:15px;">restart_alt</span>Reset</button></div>
        </div>`;
      }).join("");
      const total=subs.length;
      p.innerHTML=`<div class="calc-panel">
        <div class="calc-head"><div><div class="calc-title"><span class="material-symbols-rounded" style="color:var(--md-sys-color-primary);">theater_comedy</span>Bunk Calculator</div>
        <p class="calc-sub">Pick how many classes to bunk for each component that exists in that subject. Lecture counts ×100, Practical ×50, Skill ×25, Tutorial ×25. The percentage updates at once. <strong style="color:#128a3e;">Green = Safe (&gt;85%)</strong>, <strong style="color:#b06f00;">amber = At Risk / Condonation</strong>, <strong style="color:#b3261e;">red = Detained (&lt;75%)</strong>.</p></div>
        <div class="calc-actions"><button class="m3-btn m3-btn-outlined m3-btn-sm" onclick="resetAllBunks()"><span class="material-symbols-rounded" style="font-size:15px;">restart_alt</span>Reset all</button><button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="toggleBunkCalculator()">Hide</button></div></div>
        <div class="calc-summary"><span class="calc-chip">${total} subject${total===1?"":"s"}</span><span class="calc-chip ok">${safeN} safe after bunking</span><span class="calc-chip warn">${riskN} at risk (85%)</span><span class="calc-chip bad">${total-safeN-riskN} in condonation / detained zone</span></div>
        <div class="calc-grid">${cards}</div></div>`;
    }
    function onBunkSelectChange(el){
      const code=el.dataset.bunkCode,comp=el.dataset.bunkComp;
      if(!bunkState[code])bunkState[code]={};
      bunkState[code][comp]=parseInt(el.value,10)||0;
      renderBunkCalculator();
    }
    function resetBunkSubject(code){bunkState[code]={};renderBunkCalculator();}
    function resetAllBunks(){bunkState={};renderBunkCalculator();showToast("Bunk selections cleared.");}
    function autoMaxSafeBunk(code){
      const s=(latestConsolidatedSubjects||[]).find(x=>x.course_code===code);if(!s)return;
      if(!bunkState[code])bunkState[code]={};
      // try adding one class at a time (L first, then P, then S/T), stop before leaving SAFE (>85)
      const trial=Object.assign({},bunkState[code]);
      let changed=true,guard=0;
      while(changed&&guard<300){
        changed=false;guard++;
        for(const k of CALC_ORDER){
          if(!s.components.some(c=>c.ltps===k))continue;
          const cand=Object.assign({},trial);cand[k]=(cand[k]||0)+1;
          if(calcStatusOf(projectSubject(s,cand,null).pct).cls==="is-safe"){trial[k]=cand[k];changed=true;}
        }
      }
      bunkState[code]=trial;renderBunkCalculator();
      const t=CALC_ORDER.filter(k=>trial[k]).map(k=>`${trial[k]} ${CALC_NAMES[k]||k}`).join(", ")||"0";
      showToast(`Max safe bunk for ${code}: ${t}. You stay above 85%.`);
    }

    /* ---------- Multi-Calculator (sequential scenario planner) ---------- */
    function toggleMultiCalculator(){
      const p=document.getElementById("multiCalcPanel"),b=document.getElementById("toggleMultiBtn");
      const show=p.classList.contains("hidden");
      if(show)closeOtherPanels("multiCalcPanel","toggleMultiBtn");
      p.classList.toggle("hidden",!show);
      if(b){b.classList.toggle("m3-btn-tonal",show);b.classList.toggle("m3-btn-outlined",!show);}
      if(show)renderMultiCalculator();
    }
    function multiStepLabel(st){return `${st.action==="bunk"?"Bunk 1":"Attend 1"} ${CALC_NAMES[st.comp]||st.comp} (${st.comp})`;}
    function applyStepsToSubject(s,steps,repeats){
      // returns {proj, timeline:[pct after each single step], skipped:[comps not in subject]}
      const has={};s.components.forEach(c=>{has[c.ltps]=true;});
      const clone=JSON.parse(JSON.stringify(s));
      const timeline=[],skipped=new Set();
      for(let r=0;r<repeats;r++){
        for(const st of steps){
          if(!has[st.comp]){skipped.add(st.comp);continue;}
          const comp=clone.components.find(c=>c.ltps===st.comp);
          comp.conducted+=1;if(st.action==="attend")comp.attended+=1;
          // recompute weighted totals for clone
          let wa=0,wc=0;for(const c of clone.components){wa+=c.attended*c.weight;wc+=c.conducted*c.weight;}
          clone.weightedAtt=wa;clone.weightedCond=wc;
          timeline.push(wc>0?(wa/wc)*100:0);
        }
      }
      let wa=0,wc=0;for(const c of clone.components){wa+=c.attended*c.weight;wc+=c.conducted*c.weight;}
      const pct=wc>0?(wa/wc)*100:0;
      return{proj:{wa:wa,wc:wc,pct:pct,rounded:wc>0?Math.ceil(pct-1e-9):0},timeline:timeline,skipped:Array.from(skipped)};
    }
    function multiTargetSubjects(){
      const subs=latestConsolidatedSubjects||[];
      const found=subs.find(s=>s.course_code===multiTarget);
      return found?[found]:(subs.length?[subs[0]]:[]);
    }
    function getAvailableComps(s){const has={};(s.components||[]).forEach(c=>{has[c.ltps]=true;});return has;}
    function compOptionsForSubject(s){
      const has=getAvailableComps(s);
      const all=[["L","Lecture (L) ×100"],["P","Practical (P) ×50"],["S","Skill (S) ×25"],["T","Tutorial (T) ×25"]];
      const avail=all.filter(([k])=>has[k]);
      const list=avail.length?avail:all;
      return list.map(([k,label])=>`<option value="${k}">${label} — available</option>`).join("");
    }
    function subjectCompChips(s){
      const chips=(s.components||[]).map(c=>`<span class="calc-chip ${c.erpCompPct<75?'bad':s.roundedPct===85?'warn':'ok'}" title="${escAttr(c.ltpsName)} ×${c.weight}">${escAttr(c.ltps)}: ${c.attended}/${c.conducted} (${c.erpCompPct}%) · ×${c.weight}</span>`).join("");
      return chips||'<span class="calc-note">No components listed for this subject.</span>';
    }
    function renderMultiCalculator(){
      const p=document.getElementById("multiCalcPanel");if(!p)return;
      const subs=latestConsolidatedSubjects||[];
      if(!subs.length){p.innerHTML=calcEmpty("repeat",{title:"Multi-Calculator — Sequential Scenario Planner",sub:"Fetch attendance first. Then pick one subject and build a repeating sequence for that subject only, for example: Bunk 1 Lecture → Bunk 1 Practical → Attend 1 Skill."});return;}
      if(!subs.some(s=>s.course_code===multiTarget))multiTarget=subs[0].course_code;
      const stepsHtml=multiSteps.length?multiSteps.map((st,i)=>`${i?'<span class="step-arrow">→</span>':""}<span class="step-chip ${st.action}">${escAttr(multiStepLabel(st))}<button type="button" title="Remove step" onclick="removeMultiStep(${i})">×</button></span>`).join(""):`<span class="calc-note">No steps yet. Add a step below, for example “Bunk 1 Lecture”.</span>`;
      const targets=multiTargetSubjects();
      let safeN=0,riskN=0;
      const cards=targets.map(s=>{
        const res=applyStepsToSubject(s,multiSteps,multiRepeats),proj=res.proj,st=calcStatusOf(proj.pct);
        if(st.cls==="is-safe")safeN++;else if(st.cls==="is-risk")riskN++;
        const tl=res.timeline.slice(0,30).map((v,idx)=>{const t=calcStatusOf(v);return `<span class="tl-chip ${t.cls==="is-safe"?"ok":t.cls==="is-risk"?"warn":"bad"}" title="Step ${idx+1}">${idx+1}: ${Math.ceil(v-1e-9)}%</span>`;}).join("");
        const delta=(proj.pct-s.exactPct);
        return `<div class="calc-card ${st.cls}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;"><div><div class="calc-code">${escAttr(s.course_code)}</div><div class="calc-name">${escAttr(s.course_desc)}</div></div><span class="m3-badge ${s.badgeClass}">Now ${s.roundedPct}%</span></div>
          <div class="calc-pct-row"><div><span class="calc-pct">${proj.rounded}%</span> <span class="calc-exact">exact ${proj.pct.toFixed(2)}% · ${delta>=0?"+":""}${delta.toFixed(2)} pts (${proj.wa}/${proj.wc} weighted)</span></div><span class="calc-status">${st.label}</span></div>
          ${calcBar(proj.pct)}
          <div class="calc-note">After ${multiRepeats} round${multiRepeats===1?"":"s"} of your sequence${res.skipped.length?` · skipped (not in this subject): <strong>${escAttr(res.skipped.join(", "))}</strong>`:""}:</div>
          ${tl?`<div class="timeline">${tl}${res.timeline.length>30?`<span class="tl-chip">+${res.timeline.length-30} more steps</span>`:""}</div>`:'<div class="calc-note">Add at least one step to simulate.</div>'}
        </div>`;
      }).join("");
      p.innerHTML=`<div class="calc-panel">
        <div class="calc-head"><div><div class="calc-title"><span class="material-symbols-rounded" style="color:var(--md-sys-color-primary);">repeat</span>Multi-Calculator — Sequential Scenario Planner</div>
        <p class="calc-sub">Step 1: pick one subject. Step 2: the options below show only the parts that subject has. Step 3: add steps (Bunk or Attend, 1 class at a time) and set how many times the sequence repeats. Weights: L ×100, P ×50, S ×25, T ×25.</p></div>
        <button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="toggleMultiCalculator()">Hide</button></div>
        ${targets[0]?`<div class="calc-summary" aria-label="Components in selected subject">${subjectCompChips(targets[0])}</div>`:""}
        <div class="step-list">${stepsHtml}</div>
        <div class="multi-builder">
          <div class="field-col"><label for="multiAction">Action</label><select class="m3-select" id="multiAction"><option value="bunk">Bunk 1 class</option><option value="attend">Attend 1 class</option></select></div>
          <div class="field-col"><label for="multiComp">Component (only parts this subject has)</label><select class="m3-select" id="multiComp">${compOptionsForSubject(targets[0]||subs[0])}</select></div>
          <div><button class="m3-btn m3-btn-filled" onclick="addMultiStepFromBuilder()"><span class="material-symbols-rounded" style="font-size:16px;">add</span>Add step</button></div>
          <div><button class="m3-btn m3-btn-outlined" onclick="clearMultiSteps()">Clear steps</button></div>
          <div class="field-col"><label for="multiRepeatsSel">Repeat sequence</label><select class="m3-select" id="multiRepeatsSel" onchange="onMultiRepeatsChange(this)">${[1,2,3,4,5,10,15,20,30,40,50].map(n=>`<option value="${n}"${n===multiRepeats?" selected":""}>${n}×</option>`).join("")}</select></div>
          <div class="field-col"><label for="multiTargetSel">1 — Select subject (one only)</label><select class="m3-select" id="multiTargetSel" onchange="onMultiTargetChange(this)">${subs.map(s=>`<option value="${escAttr(s.course_code)}"${multiTarget===s.course_code?" selected":""}>${escAttr(s.course_code)} — ${escAttr(s.course_desc)}</option>`).join("")}</select></div>
        </div>
        <div class="calc-actions" style="margin-top:12px;">
          <button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="applyMultiPreset('example')">Example: Bunk 1L → Bunk 1P → Attend 1S</button>
          <button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="applyMultiPreset('bunkL')">Bunk 1 Lecture only</button>
          <button class="m3-btn m3-btn-tonal m3-btn-sm" onclick="applyMultiPreset('recover')">Attend 1L → Attend 1P → Attend 1S</button>
          <button class="m3-btn m3-btn-filled m3-btn-sm" onclick="maxSafeCycles()"><span class="material-symbols-rounded" style="font-size:15px;">shield</span>How many safe rounds?</button>
        </div>
        ${multiSafeMsg?`<div class="m3-banner info" style="margin-top:12px;">${escAttr(multiSafeMsg)}</div>`:""}
        <div class="calc-summary"><span class="calc-chip">${targets.length} subject${targets.length===1?"":"s"} simulated</span><span class="calc-chip ok">${safeN} safe (&gt;85%)</span><span class="calc-chip warn">${riskN} at risk (85%)</span><span class="calc-chip bad">${targets.length-safeN-riskN} condonation / detained</span></div>
        <div class="calc-grid">${cards||'<div class="calc-note">No subjects match the current target.</div>'}</div></div>`;
    }
    function addMultiStepFromBuilder(){
      const a=document.getElementById("multiAction"),c=document.getElementById("multiComp");
      if(!a||!c)return;
      multiSteps.push({action:a.value,comp:c.value});multiSafeMsg="";renderMultiCalculator();
    }
    function removeMultiStep(i){multiSteps.splice(i,1);multiSafeMsg="";renderMultiCalculator();}
    function clearMultiSteps(){multiSteps=[];multiSafeMsg="";renderMultiCalculator();}
    function onMultiRepeatsChange(el){multiRepeats=Math.max(1,parseInt(el.value,10)||1);multiSafeMsg="";renderMultiCalculator();}
    function onMultiTargetChange(el){multiTarget=el.value;multiSafeMsg="";const t=multiTargetSubjects()[0];if(t){const has=getAvailableComps(t);multiSteps=multiSteps.filter(st=>has[st.comp]);}renderMultiCalculator();}
    function applyMultiPreset(name){
      const _t=multiTargetSubjects()[0];const _has=_t?getAvailableComps(_t):{L:1,P:1,S:1,T:1};const _f=a=>a.filter(st=>_has[st.comp]);
      if(name==="example")multiSteps=_f([{action:"bunk",comp:"L"},{action:"bunk",comp:"P"},{action:"attend",comp:"S"}]);
      else if(name==="bunkL")multiSteps=_f([{action:"bunk",comp:"L"}]);
      else if(name==="recover")multiSteps=_f([{action:"attend",comp:"L"},{action:"attend",comp:"P"},{action:"attend",comp:"S"}]);
      if(!multiSteps.length){const first=_t&&_t.components&&_t.components[0]?_t.components[0].ltps:"L";multiSteps=[{action:"bunk",comp:first}];}
      multiSafeMsg="";renderMultiCalculator();
    }
    function maxSafeCycles(){
      const targets=multiTargetSubjects();
      if(!multiSteps.length){showToast("Add at least one step first.",true);return;}
      let safeRounds=0;
      for(let r=1;r<=200;r++){
        const ok=targets.every(s=>calcStatusOf(applyStepsToSubject(s,multiSteps,r).proj.pct).cls==="is-safe");
        if(ok)safeRounds=r;else break;
      }
      const first=targets[0];
      if(safeRounds===0){
        const s0=first?applyStepsToSubject(first,multiSteps,1).proj:null;
        multiSafeMsg=`Even 1 round is not safe for this subject${first?` (${first.course_code} would be ${s0.rounded}% — ${calcStatusOf(s0.pct).label})`:""}. Try attending more classes in the sequence.`;
      }else{
        multiSafeMsg=`You can repeat this sequence ${safeRounds} round${safeRounds===1?"":"s"} and this subject stays Safe (above 85%). Round ${safeRounds+1} would push it to risk or below.`;
        multiRepeats=safeRounds;
      }
      renderMultiCalculator();
    }
    function renderCalculators(){
      if(!document.getElementById("bunkCalcPanel").classList.contains("hidden"))renderBunkCalculator();
      if(!document.getElementById("multiCalcPanel").classList.contains("hidden"))renderMultiCalculator();
    }

  /* ===== Period Timings, Faculty Cache & Live Dashboard ===== */
const FACULTY_STORAGE_KEY = "kl_erp_faculty_map_v1";
const LATEST_TERM_STORAGE_KEY = "kl_erp_latest_term_v1";
let latestTermApplied = false;
let attTermApplied = false;
let eeTermApplied = false;

function getSemRank(s) {
  const l = String(s || "").toLowerCase();
  if (l.includes("summer") || l.includes("term")) return 3;
  if (l.includes("even")) return 2;
  if (l.includes("odd")) return 1;
  return 0;
}

function getLatestTerm() {
  try { return JSON.parse(localStorage.getItem(LATEST_TERM_STORAGE_KEY) || "null"); }
  catch { return null; }
}

function applyLatestTermToSelect(ayId, semId) {
  const latest = getLatestTerm();
  if (!latest || !latest.ay || !latest.sem) return;

  const ayEl = document.getElementById(ayId);
  const semEl = document.getElementById(semId);

  if (ayEl) {
    const targetAy = latest.ay.replace(/\s+/g, "").toLowerCase();
    const matchAy = Array.from(ayEl.options).find(o => {
      const txt = o.textContent.replace(/\s+/g, "").toLowerCase();
      const val = o.value.replace(/\s+/g, "").toLowerCase();
      return txt.includes(targetAy) || targetAy.includes(txt) || val === targetAy;
    });
    if (matchAy) ayEl.value = matchAy.value;
  }

  if (semEl) {
    const targetRank = getSemRank(latest.sem);
    const matchSem = Array.from(semEl.options).find(o => {
      const txt = o.textContent.toLowerCase();
      if (targetRank === 3) return txt.includes("summer") || txt.includes("term");
      if (targetRank === 2) return txt.includes("even");
      if (targetRank === 1) return txt.includes("odd");
      return false;
    });
    if (matchSem) semEl.value = matchSem.value;
  }
}

function applyPreviousTermToSelect(ayId, semId) {
  const latest = getLatestTerm();
  if (!latest || !latest.ay || !latest.sem) return;

  const ayEl = document.getElementById(ayId);
  const semEl = document.getElementById(semId);
  const targetAy = latest.ay.replace(/\s+/g, "").toLowerCase();
  const ayIdx = AY_OPTIONS.findIndex(([, label]) => {
    const l = label.replace(/\s+/g, "").toLowerCase();
    return l.includes(targetAy) || targetAy.includes(l);
  });

  const curRank = getSemRank(latest.sem);
  let prevAyCode = ayIdx >= 0 ? AY_OPTIONS[ayIdx][0] : getDefaultAyCode();
  let prevSemVal = "1";

  if (curRank === 3) {
    prevSemVal = "2"; // Summer / Term3 -> Even Sem (same AY)
  } else if (curRank === 2) {
    prevSemVal = "1"; // Even Sem -> Odd Sem (same AY)
  } else if (curRank === 1) {
    if (ayIdx >= 0 && ayIdx + 1 < AY_OPTIONS.length) {
      prevAyCode = AY_OPTIONS[ayIdx + 1][0];
    }
    prevSemVal = "2"; // Odd Sem -> Even Sem (previous AY)
  }

  if (ayEl) ayEl.value = prevAyCode;
  if (semEl) semEl.value = prevSemVal;
}

const PERIOD_TIMINGS = {
  1:  { start: "07:10", end: "08:00" },
  2:  { start: "08:00", end: "08:50" },
  3:  { start: "09:20", end: "10:10" },
  4:  { start: "10:10", end: "11:00" },
  5:  { start: "11:10", end: "12:00" }, // 50 min (10m break after P4)
  6:  { start: "12:00", end: "12:50" }, // 50 min
  7:  { start: "12:50", end: "13:50" }, // lunch break
  8:  { start: "13:50", end: "14:40" }, // 50 min
  9:  { start: "14:50", end: "15:40" }, // 50 min (10m break after P8)
  10: { start: "15:50", end: "16:40" }, // 50 min (10m break after P9)
  11: { start: "16:40", end: "17:30" }, // 50 min
};
let dashTimerInterval = null;
let latestTimetableData = null;
let dashboardSelectedDay = null;

function toMin(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
function fmt12(hhmm) {
  let [h, m] = hhmm.split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${String(m).padStart(2, "0")} ${ap}`;
}
function fmtCountdown(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0
    ? `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`
    : `${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}
function getFacultyMap() {
  try { return JSON.parse(localStorage.getItem(FACULTY_STORAGE_KEY) || "{}"); }
  catch { return {}; }
}
function saveFacultyFromCoursesTable(headers, rows) {
  if (!Array.isArray(headers) || !Array.isArray(rows)) return;
  const idx = n => headers.findIndex(h => h.trim().toUpperCase() === n);
  const ayI = idx("ACADEMICYEAR"), semI = idx("SEMESTER");
  const codeI = idx("COURSECODE"), ltpsI = idx("LTPS"), facI = idx("FACULTYNAME"), descI = idx("COURSEDESC");
  if (codeI < 0 || facI < 0) return;

  const map = getFacultyMap();
  let bestTerm = null;

  for (const r of rows) {
    const ay = ayI >= 0 ? (r[ayI] || "").trim() : "";
    const sem = semI >= 0 ? (r[semI] || "").trim() : "";
    const code = (r[codeI] || "").trim().toUpperCase();
    const ltps = ltpsI >= 0 ? (r[ltpsI] || "").trim().toUpperCase() : "";
    const fac = (r[facI] || "").replace(/\s+/g, " ").trim();
    const desc = descI >= 0 ? (r[descI] || "").replace(/\s+/g, " ").trim() : "";

    if (ay && sem) {
      if (
        !bestTerm ||
        ay.localeCompare(bestTerm.ay) > 0 ||
        (ay === bestTerm.ay && getSemRank(sem) > getSemRank(bestTerm.sem))
      ) {
        bestTerm = { ay, sem };
      }
    }

    if (!code) continue;
    if (fac) {
      if (ltps) map[`${code}|${ltps}`] = fac;
      if (!map[code]) map[code] = fac;
    }
    if (desc && !map[`DESC|${code}`]) map[`DESC|${code}`] = desc;
  }

  storageSet(FACULTY_STORAGE_KEY, JSON.stringify(map));
  if (bestTerm) {
    storageSet(LATEST_TERM_STORAGE_KEY, JSON.stringify(bestTerm));
  }
}
function getFacultyForSlot(code, ltps) {
  const map = getFacultyMap();
  const c = String(code || "").trim().toUpperCase();
  const l = String(ltps || "").trim().toUpperCase();
  return map[`${c}|${l}`] || map[c] || "";
}
function getCourseNameForCode(code) {
  const map = getFacultyMap();
  return map[`DESC|${String(code || "").trim().toUpperCase()}`] || "";
}
async function ensureFacultyCacheLoaded(forceCourses = false) {
  if (!forceCourses && Object.keys(getFacultyMap()).length > 0 && getLatestTerm()) return;
  try {
    const prof = await getCachedOrFetch("profile", () => apiCall("/api/profile"), forceCourses);
    const coursesTab = (prof.tabs || []).find(t => t.label.trim().toLowerCase().includes("course"));
    if (coursesTab) {
      const cd = await getCachedOrFetch(
        `breakdown:${coursesTab.href}`,
        () => apiCall(`/api/breakdown?path=${encodeURIComponent(coursesTab.href)}`),
        forceCourses
      );
      if (cd && cd.headers && cd.table_rows) saveFacultyFromCoursesTable(cd.headers, cd.table_rows);
    }
  } catch (err) {
    console.warn("ensureFacultyCacheLoaded failed:", err);
  }
}

function getDayBlocks(ttData, dayIndex) {
  if (!ttData || !Array.isArray(ttData.days)) return [];
  const dayNames = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const wantedDay = dayNames[dayIndex];
  if (!wantedDay) return [];
  const dayObj = ttData.days.find(d => String(d?.day || "").trim().toLowerCase().startsWith(wantedDay));
  if (!dayObj || !Array.isArray(dayObj.slots)) return [];
  const periods = Array.isArray(ttData.periods) ? ttData.periods : [];

  const blocks = [];
  for (let i = 0; i < dayObj.slots.length; i++) {
    const slot = dayObj.slots[i];
    if (!slot || slot.empty || !slot.code) continue;
    const pNum = Number(periods[i]) || (i + 1);
    const t = PERIOD_TIMINGS[pNum];
    if (!t) continue;
    const last = blocks[blocks.length - 1];
    if (
      last &&
      last.code === slot.code &&
      last.ltps === slot.ltps &&
      last.room === slot.room &&
      last.endPeriod + 1 === pNum
    ) {
      last.endPeriod = pNum;
      last.end = t.end;
    } else {
      blocks.push({
        code: slot.code,
        name: getCourseNameForCode(slot.code),
        ltps: slot.ltps,
        section: slot.section,
        room: slot.room,
        faculty: getFacultyForSlot(slot.code, slot.ltps),
        startPeriod: pNum,
        endPeriod: pNum,
        start: t.start,
        end: t.end,
      });
    }
  }
  return blocks;
}

function pickMeme(state, b, minsLeft) {
  if (state === "live") {
    if (minsLeft <= 5) return `Almost over! Start zipping your bag quietly in ${b.room} 😂`;
    if (minsLeft > 40) return `Class just started! Hurry up, run to room ${b.room} before attendance closes 🏃`;
    return `You're supposed to be in ${b.room} right now. Pay attention (or pretend well) 👀`;
  }
  if (state === "upcoming") {
    if (minsLeft <= 10) return `Hurry up! Move to room ${b.room} right now — don't give the faculty an excuse 🏃`;
    if (minsLeft <= 30) return `Grab water & head toward room ${b.room}. Attendance won't mark itself ☕`;
    return `Chill for now, next stop is room ${b.room} 😎`;
  }
  return "Zero classes left today! Freedom unlocked 🎉";
}

function renderDashboardRoom(block) {
  const room = String(block.room || "—");
  const section = String(block.section || "");
  return `<div class="dash-location-card">
    <div class="dash-location-kicker"><span class="material-symbols-rounded" aria-hidden="true">location_on</span>Classroom</div>
    <strong class="dash-room-number">${escAttr(room)}</strong>
    ${section ? `<span class="dash-room-section">Section ${escAttr(section)}</span>` : ""}
  </div>`;
}

function renderDashboardClassDetails(block) {
  return `<div class="dash-class-details">
    ${renderDashboardRoom(block)}
    <div class="dash-detail-stack">
      <div class="dash-detail-card"><span class="dash-detail-label">Class time</span><strong>${fmt12(block.start)} – ${fmt12(block.end)}</strong></div>
      ${block.faculty ? `<div class="dash-detail-card"><span class="dash-detail-label">Faculty</span><strong>${escAttr(block.faculty)}</strong></div>` : ""}
    </div>
  </div>`;
}

function renderDashboardWeekNav(ttData, todayIndex, selectedIndex) {
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const shortDays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return `<section class="dash-week-card" aria-label="Weekly schedule preview">
    <div class="dash-week-heading"><div><span class="dash-detail-label">Plan ahead</span><h3>Week at a glance</h3></div><span>Choose a day to preview its classes</span></div>
    <div class="dash-week-days">${days.map((name, index) => {
      const count = getDayBlocks(ttData, index).length;
      const selected = index === selectedIndex;
      return `<button type="button" class="dash-week-day ${selected ? "is-selected" : ""} ${index === todayIndex ? "is-today" : ""}" onclick="selectDashboardDay(${index})" aria-pressed="${selected}" aria-label="${escAttr(name)}, ${count} ${count === 1 ? "class" : "classes"}" title="${escAttr(name)}${index === todayIndex ? " · Today" : ""}">
        <span class="dash-week-day-name">${shortDays[index]}</span><strong>${count || "—"}</strong><small>${count ? (count === 1 ? "class" : "classes") : "off"}</small>
      </button>`;
    }).join("")}</div>
  </section>`;
}

function dashboardIsActive() {
  return !document.getElementById("tab-dashboard")?.classList.contains("hidden");
}

function startDashboardClock() {
  clearInterval(dashTimerInterval);
  dashTimerInterval = null;
  const todayIndex = new Date().getDay();
  const nowSec = new Date().getHours() * 3600 + new Date().getMinutes() * 60 + new Date().getSeconds();
  const hasUpcomingOrLiveClass = getDayBlocks(latestTimetableData, todayIndex).some(block => toMin(block.end) * 60 > nowSec);
  if (dashboardIsActive() && (dashboardSelectedDay === null || dashboardSelectedDay === todayIndex) && hasUpcomingOrLiveClass) {
    dashTimerInterval = setInterval(() => {
      renderDashboardSnapshot();
      const current = new Date();
      const currentSec = current.getHours() * 3600 + current.getMinutes() * 60 + current.getSeconds();
      const remains = getDayBlocks(latestTimetableData, current.getDay()).some(block => toMin(block.end) * 60 > currentSec);
      if (!remains || !dashboardIsActive()) {
        clearInterval(dashTimerInterval);
        dashTimerInterval = null;
      }
    }, 1000);
  }
}

function selectDashboardDay(dayIndex) {
  const nextDay = Number(dayIndex);
  if (!Number.isInteger(nextDay) || nextDay < 0 || nextDay > 6) return;
  dashboardSelectedDay = nextDay === new Date().getDay() ? null : nextDay;
  renderDashboardSnapshot();
  startDashboardClock();
}

function getDashboardSchedulePayload() {
  if (!latestTimetableData) return null;
  const dayIndex = dashboardSelectedDay === null ? new Date().getDay() : dashboardSelectedDay;
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const blocks = getDayBlocks(latestTimetableData, dayIndex);
  if (!blocks.length) return null;
  const lines = blocks.map((block, index) => {
    const details = [block.section ? `Section ${block.section}` : "", block.faculty || ""].filter(Boolean).join(" · ");
    return `${index + 1}. ${fmt12(block.start)}–${fmt12(block.end)}  ${block.code}${block.ltps ? ` [${block.ltps}]` : ""}  |  Room ${block.room || "—"}${details ? `  |  ${details}` : ""}`;
  });
  return { title: `${dayNames[dayIndex]} class schedule`, text: `${dayNames[dayIndex]} class schedule\n\n${lines.join("\n")}` };
}

async function copyDashboardSchedule() {
  const payload = getDashboardSchedulePayload();
  if (!payload) {
    showToast("There are no classes to copy for this day.", true);
    return;
  }
  try {
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(payload.text);
      copied = true;
    } else {
      const input = document.createElement("textarea");
      input.value = payload.text;
      input.setAttribute("readonly", "");
      input.style.position = "fixed";
      input.style.opacity = "0";
      document.body.appendChild(input);
      input.select();
      copied = document.execCommand("copy");
      input.remove();
    }
    showToast(copied ? "Schedule copied to clipboard." : "Could not copy the schedule. Try again.", !copied);
  } catch {
    showToast("Clipboard access is unavailable in this browser.", true);
  }
}

async function shareDashboardSchedule() {
  const payload = getDashboardSchedulePayload();
  if (!payload) {
    showToast("There are no classes to share for this day.", true);
    return;
  }
  if (navigator.share) {
    try {
      await navigator.share(payload);
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
    }
  }
  await copyDashboardSchedule();
}

function renderDashboardSnapshot() {
  const box = document.getElementById("dashContent");
  if (!box || !latestTimetableData) return;

  const now = new Date();
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const todayIdx = now.getDay();
  const dayIdx = dashboardSelectedDay === null ? todayIdx : dashboardSelectedDay;
  const isToday = dayIdx === todayIdx;
  const dayNamesFull = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const dayName = dayNamesFull[dayIdx];
  const dayLabel = isToday
    ? now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short" })
    : `${dayName} schedule preview`;
  const lt = getLatestTerm();
  const termBadge = lt ? `<span class="m3-badge warn" style="margin-left:6px;">${escAttr(lt.ay)} • ${escAttr(lt.sem)}</span>` : "";
  const blocks = getDayBlocks(latestTimetableData, dayIdx);
  const selectedDateKey = toLocalDateKey(getDateForWeekday(dayIdx));
  const dayHoliday = selectedDateKey === todaysHolidayDateKey ? todaysHoliday : null;

  let heroHtml = "";
  if (!blocks.length) {
    const isSunday = dayIdx === 0;
    heroHtml = `<div class="dash-hero done">
      <div class="dash-status-row">
        <span class="dash-live-pill done">${dayHoliday ? "Public Holiday" : isSunday ? "Sunday Holiday" : isToday ? "Branch Off" : "No classes planned"}</span>
        <span class="dash-meta">${escAttr(dayLabel)} ${termBadge}</span>
      </div>
      <div class="dash-course-title">${isToday && !isSunday ? "No classes today — you have Branch Off!" : `No classes scheduled for ${escAttr(dayName)}.`}</div>
      <div class="dash-meme">${isToday ? "Enjoy the break. Pick another day above to check what is coming up." : "Pick another weekday above to preview its classes."}</div>
    </div>`;
  } else if (!isToday) {
    const first = blocks[0];
    heroHtml = `<div class="dash-hero upcoming">
      <div class="dash-status-row"><span class="dash-live-pill upcoming">Week preview · ${blocks.length} ${blocks.length === 1 ? "class" : "classes"}</span><span class="dash-meta">${escAttr(dayLabel)} ${termBadge}</span></div>
      <div class="dash-course-title">First class · ${escAttr(first.code)} [${escAttr(first.ltps)}] ${first.name ? `— ${escAttr(first.name)}` : ""}</div>
      ${renderDashboardClassDetails(first)}
      <div class="dash-meme">Your first class starts at ${fmt12(first.start)}. The full day is listed below.</div>
    </div>`;
  } else {
    let ongoing = null, next = null;
    for (const b of blocks) {
      const s = toMin(b.start) * 60;
      const e = toMin(b.end) * 60;
      if (nowSec >= s && nowSec < e) { ongoing = { ...b, startSec: s, endSec: e }; break; }
      if (nowSec < s && !next) { next = { ...b, startSec: s, endSec: e }; }
    }
    if (ongoing) {
    const leftSec = ongoing.endSec - nowSec;
    const progressPct = Math.min(100, Math.max(0, ((nowSec - ongoing.startSec) / Math.max(1, ongoing.endSec - ongoing.startSec)) * 100));
    const pLabel = ongoing.startPeriod === ongoing.endPeriod ? `P${ongoing.startPeriod}` : `P${ongoing.startPeriod}–P${ongoing.endPeriod}`;
    heroHtml = `<div class="dash-hero live">
      <div class="dash-status-row">
        <span class="dash-live-pill live"><span class="live-dot"></span>Ongoing • ${pLabel}</span>
        <span class="dash-meta">${escAttr(dayLabel)} • ${fmt12(ongoing.start)} – ${fmt12(ongoing.end)}</span>
      </div>
      <div class="dash-course-title">${escAttr(ongoing.code)} [${escAttr(ongoing.ltps)}] ${ongoing.name ? `— ${escAttr(ongoing.name)}` : ""}</div>
      ${renderDashboardClassDetails(ongoing)}
      <div class="dash-timer">${fmtCountdown(leftSec)} <span style="font-size:13px;font-weight:600;color:var(--md-sys-color-on-surface-variant);">left in class</span></div>
      <div class="dash-progress" role="progressbar" aria-label="Class progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progressPct.toFixed(0)}"><div class="dash-progress-fill" style="width:${progressPct.toFixed(1)}%"></div></div>
      <div class="dash-meme">${escAttr(pickMeme("live", ongoing, leftSec / 60))}</div>
    </div>`;
    } else if (next) {
    const leftSec = next.startSec - nowSec;
    const pLabel = next.startPeriod === next.endPeriod ? `P${next.startPeriod}` : `P${next.startPeriod}–P${next.endPeriod}`;
    heroHtml = `<div class="dash-hero upcoming">
      <div class="dash-status-row">
        <span class="dash-live-pill upcoming">Upcoming • ${pLabel}</span>
        <span class="dash-meta">${escAttr(dayLabel)} • ${fmt12(next.start)} – ${fmt12(next.end)}</span>
      </div>
      <div class="dash-course-title">${escAttr(next.code)} [${escAttr(next.ltps)}] ${next.name ? `— ${escAttr(next.name)}` : ""}</div>
      ${renderDashboardClassDetails(next)}
      <div class="dash-timer">${fmtCountdown(leftSec)} <span style="font-size:13px;font-weight:600;color:var(--md-sys-color-on-surface-variant);">until class starts</span></div>
      <div class="dash-meme">${escAttr(pickMeme("upcoming", next, leftSec / 60))}</div>
    </div>`;
    } else {
    heroHtml = `<div class="dash-hero done">
      <div class="dash-status-row"><span class="dash-live-pill done">All Done</span><span class="dash-meta">${escAttr(dayLabel)}</span></div>
      <div class="dash-course-title">Today's classes are over</div>
      <div class="dash-meme">${escAttr(pickMeme("done", null, 0))}</div>
    </div>`;
    }
  }

  const completed = isToday ? blocks.filter(block => toMin(block.end) * 60 <= nowSec).length : null;
  const remaining = isToday ? blocks.length - completed : null;
  const dayStatsHtml = `<div class="dash-day-stats">
    <div><span class="dash-detail-label">Classes</span><strong>${blocks.length}</strong></div>
    <div><span class="dash-detail-label">${isToday ? "Completed" : "First class"}</span><strong>${isToday ? completed : blocks.length ? fmt12(blocks[0].start) : "—"}</strong></div>
    <div><span class="dash-detail-label">${isToday ? "Remaining" : "Last class"}</span><strong>${isToday ? remaining : blocks.length ? fmt12(blocks[blocks.length - 1].end) : "—"}</strong></div>
  </div>`;

  const listHtml = blocks.map(b => {
    const s = toMin(b.start) * 60, e = toMin(b.end) * 60;
    const isNow = isToday && nowSec >= s && nowSec < e;
    const isPast = isToday && nowSec >= e;
    const pLabel = b.startPeriod === b.endPeriod ? `P${b.startPeriod}` : `P${b.startPeriod}–P${b.endPeriod}`;
    return `<div class="dash-item ${isNow ? "is-ongoing" : isPast ? "is-past" : ""}">
      <div class="dash-item-main">
        <div style="font-weight:700;font-size:14px;display:flex;align-items:center;gap:7px;">
          ${isNow ? `<span class="live-dot"></span>` : ""}
          <span class="mono" style="color:var(--md-sys-color-primary);">${escAttr(b.code)} [${escAttr(b.ltps)}]</span>
          <span class="m3-badge ${isNow ? "fail" : isPast ? "pass" : "warn"}">${pLabel}</span>
        </div>
        <div class="dash-item-meta">
          <span><span class="material-symbols-rounded" aria-hidden="true">schedule</span>${fmt12(b.start)} – ${fmt12(b.end)}</span>
          ${b.faculty ? `<span><span class="material-symbols-rounded" aria-hidden="true">person</span>${escAttr(b.faculty)}</span>` : ""}
        </div>
      </div>
      <div class="dash-item-room"><span class="dash-location-kicker">Room</span><strong class="dash-room-number">${escAttr(b.room || "—")}</strong></div>
      <span class="m3-badge ${!isToday ? "neutral" : isNow ? "fail" : isPast ? "pass" : "cond"}">${!isToday ? "Scheduled" : isNow ? "Ongoing" : isPast ? "Done" : "Upcoming"}</span>
    </div>`;
  }).join("");

  box.innerHTML = renderDashboardWeekNav(latestTimetableData, todayIdx, dayIdx) + heroHtml + dayStatsHtml + `<div class="dash-schedule-heading"><div><span class="dash-detail-label">Your day at a glance</span><h3>${isToday ? "Today's schedule" : `${escAttr(dayName)} schedule`}</h3></div><div class="dash-schedule-actions"><div class="dash-schedule-meta">${termBadge}</div><button type="button" class="m3-btn m3-btn-outlined m3-btn-sm" onclick="copyDashboardSchedule()"><span class="material-symbols-rounded">content_copy</span>Copy</button><button type="button" class="m3-btn m3-btn-tonal m3-btn-sm" onclick="shareDashboardSchedule()"><span class="material-symbols-rounded">share</span>Share</button></div></div>${blocks.length ? `<div class="dash-list">${listHtml}</div>` : `<div class="dash-empty-plan"><span class="material-symbols-rounded">event_available</span><strong>No classes scheduled</strong><span>Your open day is clear. Preview another weekday above.</span></div>`}`;
}

/* ===== Today's Holiday Greeting ===== */
const HOLIDAYS_REGION = "AP";
let todaysHoliday = null;
let todaysHolidayDateKey = "";

function toLocalDateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function getDateForWeekday(dayIndex) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() + (dayIndex - d.getDay()));
  return d;
}

function getHolidayLabel(holiday) {
  if (typeof holiday?.name === "string") return holiday.name;
  return holiday?.name?.en || holiday?.localName || "Holiday";
}

function getFixedHolidayFallback(dateKey) {
  return dateKey.endsWith("-01-01")
    ? { date: dateKey, name: { en: "New Year's Day" } }
    : null;
}

function getDashboardGreetingMarkup(now = new Date()) {
  const dateLabel = now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const holidayIsToday = todaysHoliday && todaysHolidayDateKey === toLocalDateKey(now);
  let message = now.getHours() < 12 ? "Good morning!" : now.getHours() < 17 ? "Good afternoon!" : "Good evening!";
  let icon = "waving_hand";

  if (holidayIsToday) {
    const name = getHolidayLabel(todaysHoliday);
    message = /new year/i.test(name) ? "Happy New Year!" : `Happy ${name}!`;
    icon = "celebration";
  }

  return `<div class="dashboard-greeting" role="status" aria-live="polite"><span class="material-symbols-rounded" aria-hidden="true">${icon}</span><div><strong>${escAttr(message)}</strong><span>${escAttr(dateLabel)}</span></div></div>`;
}

function renderDashboardGreeting() {
  const greeting = document.getElementById("dashboardGreeting");
  if (greeting) greeting.innerHTML = getDashboardGreetingMarkup();
}

async function ensureHolidaysLoaded(year = new Date().getFullYear()) {
  const todayKey = toLocalDateKey();
  try {
    const regionParam = HOLIDAYS_REGION ? `&region=${encodeURIComponent(HOLIDAYS_REGION)}` : "";
    const url = `https://turnshift.app/api/v1/free/holidays?country=IN${regionParam}&year=${year}`;
    const res = await fetchWithTimeout(url, {}, 10000);
    if (!res.ok) throw new Error(`Holiday API returned HTTP ${res.status}.`);
    const data = await res.json();
    const holidays = Array.isArray(data?.holidays) ? data.holidays : [];
    todaysHoliday = holidays.find(holiday => String(holiday?.date || "").slice(0, 10) === todayKey) || getFixedHolidayFallback(todayKey);
  } catch (err) {
    console.warn("Holiday lookup failed:", err);
    todaysHoliday = getFixedHolidayFallback(todayKey);
  }
  todaysHolidayDateKey = todayKey;
  renderDashboardGreeting();
  if (dashboardIsActive() && latestTimetableData) renderDashboardSnapshot();
}

async function loadDashboard(fresh = false) {
  const box = document.getElementById("dashContent");
  if (!box) return;
  clearInterval(dashTimerInterval);
  dashTimerInterval = null;
  let stop = () => {};
  if (fresh) beginGlobalProgress();
  else stop = startSmartLoader(box, "Loading Today's Dashboard...");
  try {
    await ensureFacultyCacheLoaded(fresh);
    ensureHolidaysLoaded(new Date().getFullYear());
    if (!latestTermApplied || fresh) {
      applyLatestTermToSelect("ttAy", "ttSem");
      applyLatestTermToSelect("attAy", "attSem");
      applyPreviousTermToSelect("eeAy", "eeSem");
      latestTermApplied = true;
      attTermApplied = true;
      eeTermApplied = true;
    }
    const ay = document.getElementById("ttAy").value;
    const sem = document.getElementById("ttSem").value;
    const k = `timetable:${ay}:${sem}`;
    const d = await getCachedOrFetch(k, () => apiCall(`/api/timetable?academicyear=${ay}&semesterid=${sem}`), fresh);
    stop();
    if (fresh) endGlobalProgress();
    latestTimetableData = d;
    renderDashboardSnapshot();
    startDashboardClock();
  } catch (e) {
    stop();
    if (fresh) endGlobalProgress();
    handleLoadFailure(box, e, "loadDashboard(false)", fresh);
  }
}

/* ===== Theme Toggle (Default: Light) ===== */
const THEME_STORAGE_KEY = "kl_erp_theme";

function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem(THEME_STORAGE_KEY, next); } catch {}

  const icon = document.getElementById("themeToggleIcon");
  const label = document.getElementById("themeToggleLabel");
  if (icon) icon.textContent = next === "light" ? "dark_mode" : "light_mode";
  if (label) label.textContent = next === "light" ? "Dark" : "Light";

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", next === "light" ? "#f3f5fa" : "#090c12");
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute("data-theme") || "light";
  applyTheme(cur === "light" ? "dark" : "light");
}

const commandPaletteItems = [
  { label: "Dashboard", detail: "Live class status and today's schedule", icon: "dashboard", group: "Pages", tab: "dashboard" },
  { label: "CGPA", detail: "Cumulative performance and semester grades", icon: "analytics", group: "Pages", tab: "cgpa" },
  { label: "End exam results", detail: "Browse end exam results by term", icon: "workspace_premium", group: "Pages", tab: "endexam" },
  { label: "Internal marks", detail: "View internal assessment components", icon: "assignment", group: "Pages", tab: "internals" },
  { label: "Attendance", detail: "Attendance, condonation and calculators", icon: "event_available", group: "Pages", tab: "attendance" },
  { label: "Timetable", detail: "Weekly classes, rooms and faculty", icon: "calendar_view_week", group: "Pages", tab: "timetable" },
  { label: "Exam seating", detail: "Find your exam room and seat details", icon: "event_seat", group: "Pages", tab: "seating" },
  { label: "Fee dues", detail: "Review fee structure and outstanding dues", icon: "account_balance_wallet", group: "Pages", tab: "feedues" },
  { label: "Fee orders", detail: "View fee payment order history", icon: "receipt_long", group: "Pages", tab: "feeorders" },
  { label: "Handouts", detail: "Browse course materials and downloads", icon: "menu_book", group: "Pages", tab: "handouts" },
  { label: "Student profile", detail: "Your student information and details", icon: "person", group: "Pages", tab: "profile" },
  { label: "Refresh current section", detail: "Fetch the latest data for this page", icon: "sync", group: "Actions", action: "refresh" },
  { label: "Switch appearance", detail: "Toggle between light and dark mode", icon: "contrast", group: "Actions", action: "theme" },
];
let commandPaletteOpen = false;
let commandActiveIndex = 0;
let commandFilteredItems = commandPaletteItems;
let commandReturnFocus = null;
let commandLastQuery = "";

function openCommandPalette() {
  if (document.getElementById("appView")?.classList.contains("hidden")) return;
  const scrim = document.getElementById("commandPalette");
  const input = document.getElementById("commandSearch");
  if (!scrim || !input) return;
  commandReturnFocus = document.activeElement;
  commandPaletteOpen = true;
  scrim.classList.add("open");
  scrim.setAttribute("aria-hidden", "false");
  document.body.classList.add("command-open");
  input.value = "";
  commandActiveIndex = 0;
  renderCommandResults();
  requestAnimationFrame(() => input.focus());
}

function closeCommandPalette() {
  const scrim = document.getElementById("commandPalette");
  if (!scrim || !commandPaletteOpen) return;
  commandPaletteOpen = false;
  scrim.classList.remove("open");
  scrim.setAttribute("aria-hidden", "true");
  document.body.classList.remove("command-open");
  if (commandReturnFocus && typeof commandReturnFocus.focus === "function") commandReturnFocus.focus();
}

function renderCommandResults() {
  const input = document.getElementById("commandSearch");
  const results = document.getElementById("commandResults");
  if (!input || !results) return;
  const query = input.value.trim().toLowerCase();
  if (query !== commandLastQuery) {
    commandLastQuery = query;
    commandActiveIndex = 0;
  }
  commandFilteredItems = commandPaletteItems.filter(item =>
    `${item.label} ${item.detail} ${item.group}`.toLowerCase().includes(query)
  );
  commandActiveIndex = Math.min(commandActiveIndex, Math.max(0, commandFilteredItems.length - 1));
  if (!commandFilteredItems.length) {
    results.innerHTML = `<div class="command-empty"><span class="material-symbols-rounded">search_off</span><strong>No matching pages</strong><span>Try a different search term.</span></div>`;
    return;
  }
  results.innerHTML = commandFilteredItems.map((item, index) => `<button type="button" class="command-result ${index === commandActiveIndex ? "is-active" : ""}" role="option" aria-selected="${index === commandActiveIndex}" data-command-index="${index}" onclick="executeCommand(${index})" onmouseenter="setCommandActive(${index})">
    <span class="command-result-icon material-symbols-rounded" aria-hidden="true">${escAttr(item.icon)}</span>
    <span class="command-result-copy"><strong>${escAttr(item.label)}</strong><small>${escAttr(item.detail)}</small></span>
    <span class="command-result-group">${escAttr(item.group)}</span>
    ${index === commandActiveIndex ? `<span class="material-symbols-rounded command-result-enter" aria-hidden="true">keyboard_return</span>` : ""}
  </button>`).join("");
}

function setCommandActive(index) {
  commandActiveIndex = index;
  document.querySelectorAll(".command-result").forEach((button, buttonIndex) => {
    const active = buttonIndex === commandActiveIndex;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-selected", String(active));
    let hint = button.querySelector(".command-result-enter");
    if (active && !hint) {
      hint = document.createElement("span");
      hint.className = "material-symbols-rounded command-result-enter";
      hint.setAttribute("aria-hidden", "true");
      hint.textContent = "keyboard_return";
      button.appendChild(hint);
    } else if (!active && hint) {
      hint.remove();
    }
  });
}

function handleCommandKeydown(event) {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!commandFilteredItems.length) return;
    const delta = event.key === "ArrowDown" ? 1 : -1;
    commandActiveIndex = (commandActiveIndex + delta + commandFilteredItems.length) % commandFilteredItems.length;
    renderCommandResults();
  } else if (event.key === "Enter") {
    event.preventDefault();
    executeCommand(commandActiveIndex);
  } else if (event.key === "Escape") {
    event.preventDefault();
    closeCommandPalette();
  }
}

function executeCommand(index) {
  const item = commandFilteredItems[index];
  if (!item) return;
  closeCommandPalette();
  if (item.tab) {
    switchTab(item.tab);
    return;
  }
  if (item.action === "theme") {
    toggleTheme();
    return;
  }
  if (item.action === "refresh") {
    const activeTab = document.querySelector(".m3-nav-chip.active")?.dataset.tab || "dashboard";
    const refresh = {
      dashboard: () => loadDashboard(true),
      cgpa: () => loadCgpa(true),
      endexam: () => loadEndExam(true),
      internals: () => loadInternals(true),
      attendance: () => loadAttendance(true),
      timetable: () => loadTimetable(true),
      seating: () => loadSeating(true),
      feedues: () => loadFeeDues(true),
      feeorders: () => loadFeeOrders(true),
      handouts: () => loadHandouts(true),
      profile: () => loadProfile(true),
    }[activeTab];
    if (refresh) refresh();
  }
}

document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (commandPaletteOpen) closeCommandPalette();
    else openCommandPalette();
  } else if (event.key === "Escape" && commandPaletteOpen) {
    closeCommandPalette();
  }
});

applyTheme(storageGet(THEME_STORAGE_KEY, "light") || "light");

populateSelects();
bindCaptchaAutoFill();
renderDashboardGreeting();
setInterval(renderDashboardGreeting, 60000);
if (getCookies()) { showApp(); switchTab("dashboard"); } else showLogin(false);
    if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
      .then(reg => reg.update().catch(() => {}))
      .catch(() => {});
  });
}
