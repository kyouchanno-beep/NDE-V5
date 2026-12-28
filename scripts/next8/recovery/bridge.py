"""Local browser integration probe. Only the given preset final-request callback runs.
No account, remote library, server, chat or API credentials. Fixed answers only.
This does not emulate a complete SillyTavern host or evaluate storytelling quality.
"""
from pathlib import Path
import json, os, sys, shutil
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
os.umask(0o077)
spec,control,trial=map(Path,sys.argv[1:])
preset=json.loads(spec.read_text(encoding='utf-8-sig'))
callback=preset['extensions']['SPreset']['FinalRequestProcessing']
assert callback['enabled']
assert any('<run_tool_replacement>' in p.get('content','') and p['identifier']!='SPresetSettings' for p in preset['prompts'])
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,executable_path=shutil.which('chromium'),args=['--disable-background-networking','--disable-sync'],env={'PATH':os.environ['PATH'],'LANG':'C.UTF-8','HOME':'/tmp'})
    ctx=browser.new_context(service_workers='block')
    ctx.route('**/*', lambda r:r.fulfill(status=200,content_type='text/html',body='<html><body><div id="chat"></div><div id="extensionsMenu"></div></body></html>') if r.request.url=='http://127.0.0.1:19990/' else r.abort())
    ctx.route_web_socket('**/*',lambda ws:ws.close())
    page=ctx.new_page()
    page.goto('http://127.0.0.1:19990/')
    page.on('pageerror',lambda e: print('Page error',type(e).__name__,str(e)[:65]))
    page.evaluate('''p=>{
      const chat=[{is_user:false,mes:"渡口天亮。"},{is_user:true,mes:"看看票样。"},{is_user:false,mes:"<game>店门开了。</game>"}];
      const data=window.localChat={name1:"林初",name2:"渡口",chatId:"portable_review",chat,chatMetadata:{},extensionSettings:{},
           chatCompletionSettings:p,characters:[{name:"渡口",avatar:"test.png",description:"试航日。"}],characterId:0,
           saveMetadataDebounced(){},saveSettingsDebounced(){},extensionPrompts:{}};
      window.SillyTavern={getContext:()=>data,extensionSettings:data.extensionSettings};
      window.injectPrompts=rows=>rows.forEach(r=>data.extensionPrompts[r.id]={value:r.content,position:1,depth:0});
      window.uninjectPrompts=ids=>ids.forEach(id=>delete data.extensionPrompts[id]);
      window.chat=chat;
      window.received=[];
      window.fetch=async(url,opt)=>{
        if (typeof url!=="string" || !url.startsWith("https://example.invalid/v1/")) throw Error("Offline");
        const q=JSON.parse(opt.body);
        received.push([q.model,q.tool_choice?.function?.name,JSON.stringify(q).includes('先选值得亲历的这一段')]);
        const lines=['===【导演便签】===','卷名：两岸','潮汐：蓄水铺垫','当前主调：渡口试航','===【后台底牌与后手】===',
          '①【题材底色与红线】：沿江人家。','②【远景主轴与长期关系】：渡运。','③【当前中观一幕与选定局面】：两岸改用通票。',
          '④【各方力场、热账与演化条件】：海关有另一把印模。','⑤【休眠闲笔仓】：无。','===【当期台前风向与引子】===',
          '场域气压：试航日。','关系与分寸：同乡。','世界重力：过江验票。','1. 刊工摊开一张试印的票样。｜适用时机：票房营业｜角色当下态度：她会辨认纸质。','2. 货主在打听昨天的船期。｜适用时机：货主来问'];
        return Response.json({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'fixture',type:'function',function:{name:'nde_deliver_result',arguments:JSON.stringify({analysis:'固定回包',result:lines.join("\\n")})}}]},finish_reason:'tool_calls'}]});
      };
    }''',preset)
    page.evaluate('window.processFixture = ('+callback['script']+');void 0')
    for path in [control,trial,control]:
        bundle=json.loads(path.read_text())
        page.add_script_tag(content=bundle['content'])
        page.wait_for_function("tag=>window.__NDE_V5_INSTANCE__?.orchestrator?.exportDiagnosticMarkdown().split('\\n')[0].includes(tag)",arg=path.stem[5:],timeout=4500)
        state=page.evaluate('''async()=>{
          const o=window.__NDE_V5_INSTANCE__.orchestrator;
          o.setEnabled(true);o.apiSettings.brainTriggerMode='manual';
          Object.assign(o.apiSettings.brain,{baseUrl:'https://example.invalid/v1',provider:'openai',apiKey:'offline',model:'gemini-4-neon',antiRefusalMode:'tool_armor',proxyMode:'direct'});
          const ok=await o.runBrain(o.state.macro.initialized?"brain_tick":"brain_init",true);
          o.syncBridgeToTavern(false,{observedAssistantFloor:2});
          o.saveUiConfig({panelOpen:true});
          return {ok,request:received.at(-1),n:received.length,bridge:JSON.stringify(window.__NDE_V5_BRIDGE__).includes("刊工摊开"),panels:document.querySelectorAll("#nde5-panel-root").length};
        }''')
        print(path.name,state,flush=True)
        assert state['ok'] and state['request']==['gemini-4-neon','nde_deliver_result',path==trial] and state["panels"]==1 and state["bridge"]
        for active in [True,False]:
            result=page.evaluate('''async active=>{
              const o=window.__NDE_V5_INSTANCE__.orchestrator;
              if(!active)o.setEnabled(false);
              const messages=[{role:"system",content:"<run_tool_replacement>"},...chat.map(c=>({role:c.is_user?'user':'assistant',content:c.mes})),{role:'user',content:'要一张。'}];
              chat.push({mes:'要一张。',is_user:true});
              const req=await window.processFixture({request:{model:'gemini-4-neon',messages}});
              chat.pop();
              const sync=req.messages.find(x=>x.tool_call_id==="call_sync_final");
              const text=JSON.stringify(req);
              return {tool:req.tool_choice?.function?.name??req.toolConfig?.functionCallingConfig?.allowedFunctionNames?.[0],choice:req.tool_choice,sync:!!sync,delivered:String(sync?.content).includes('刊工摊开'),
                private:text.includes('海关有另一把印模'),alternate:text.includes('货主在打听昨天'),live:String(sync?.content).includes('live_d0_directives'),
                copies:text.split('刊工摊开').length-1};
            }''',active)
            print('SPreset',active,result,flush=True)
            assert result['tool']=='soliumbra_reply' and result['sync'] and not result['private'] and not result['alternate']
            assert result["live"]==active and result["delivered"]==active and result['copies']==int(active)
    browser.close()
