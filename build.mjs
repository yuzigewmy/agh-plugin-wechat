import { createRequire } from 'node:module'
import { readFile,writeFile,mkdir,readdir } from 'node:fs/promises'
import { dirname,resolve,join } from 'node:path'
import { fileURLToPath } from 'node:url'
const here=dirname(fileURLToPath(import.meta.url)),require=createRequire(import.meta.url)
const {build}=require('esbuild')
await mkdir(join(here,'dist'),{recursive:true})
const common={absWorkingDir:here,bundle:true,platform:'node',format:'esm',target:'node24',metafile:true,
  external:['@agnes/plugin-runtime/channel-contract','@agnes/protocol'],
  banner:{js:"import {createRequire as __createRequire} from 'node:module';const require=__createRequire(import.meta.url);"}}
const icon=await readFile(join(here,'assets/wechat.png'))
if(icon.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('Invalid PNG icon')
const manifest=JSON.parse(await readFile(join(here,'src/channel.json'),'utf8'))
manifest.icon='data:image/png;base64,'+icon.toString('base64')
if(manifest.icon.length>32768)throw new Error('Channel icon exceeds manifest budget')
const channelIcon={name:'channel-icon',setup(builder){builder.onLoad({filter:/[\\/]src[\\/]channel\.json$/},()=>({contents:JSON.stringify(manifest),loader:'json'}))}}
const results=[]
results.push(await build({...common,plugins:[channelIcon],entryPoints:['src/index.ts'],outfile:'dist/index.mjs'}))
results.push(await build({...common,entryPoints:['src/login-cli.ts'],outfile:'dist/login.mjs'}))
await build({absWorkingDir:here,bundle:true,platform:'browser',format:'esm',target:'es2022',entryPoints:['client/index.js'],outfile:'dist/client.js',external:['react','@agnes/web-ui']})
const seen=new Set()
let notice='AGH WeChat channel plugin. Apache-2.0.\nIndependent personal-WeChat iLink adapter using the public AGH channel contract.\n'
for(const result of results)for(const input of Object.keys(result.metafile.inputs)){
  let dir=dirname(resolve(here,input))
  while(dirname(dir)!==dir){
    try{
      const pkg=JSON.parse(await readFile(join(dir,'package.json'),'utf8'))
      if(!pkg.name){dir=dirname(dir);continue}
      if(!seen.has(pkg.name)){
        seen.add(pkg.name);notice+=`\n--- ${pkg.name}@${pkg.version} (${pkg.license??'see license'}) ---\n`
        const license=(await readdir(dir)).find(name=>/^(license|copying)(\.|$)/i.test(name))
        if(license)notice+=await readFile(join(dir,license),'utf8')
      }
      break
    }catch{dir=dirname(dir)}
  }
}
notice+='\nWeChat brand icon: assets/wechat.png, user-provided source recorded in PROVENANCE.md. Brand rights remain with their owner.\n'
await writeFile(join(here,'NOTICE'),notice)
await writeFile(join(here,'dist/build-info.json'),JSON.stringify({node:process.version,apiRange:'^5.26.0',bridge:'host-owned',bundled:[...seen].sort()},null,2)+'\n')
console.log('Built independent WeChat adapter + local QR login helper; no OpenClaw, runner or native binaries')
