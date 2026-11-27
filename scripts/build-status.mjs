import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';
import {mkdirSync} from 'node:fs';
const root=dirname(dirname(fileURLToPath(import.meta.url))),local=join(root,'.local');
mkdirSync(local,{recursive:true});
const result=spawnSync('xcrun',['swiftc',join(root,'native/StatusItem.swift'),'-o',join(local,'memora-status'),'-framework','AppKit'],{stdio:'inherit',env:{...process.env,CLANG_MODULE_CACHE_PATH:join(local,'status-clang-cache')}});
if(result.error)throw result.error;process.exitCode=result.status??1;
