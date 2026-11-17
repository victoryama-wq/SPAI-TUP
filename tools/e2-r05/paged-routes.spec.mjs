import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
const url=new URL('../../src/app/core/auth/module-route-access.ts',import.meta.url),source=await readFile(url,'utf8');
const file=ts.createSourceFile('module-route-access.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const wanted=['MODULE_PATHS','canOpenModule','firstAuthorizedPath','canAccessModulePath'];
const parts=wanted.map(name=>{const node=file.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name
 ||ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>d.name.getText(file)===name));assert(node,name);return node.getText(file).replace(/^export\s+/,'');});
const js=ts.transpileModule(parts.join('\n')+'\nglobalThis.check=canAccessModulePath;', {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const context={hasAccess:(user,module)=>user?.active===true&&user.permissions?.includes(module),canOpenSystemsInbox:()=>false,
 canOpenPrivateRecovery:()=>false,retirementOperatorLocal:()=>false,consolidatedLocal:()=>false};vm.runInNewContext(js,context);
for(const [path,module] of [['/grupos/consulta','grupos'],['/asignaturas/consulta','asignaturas'],['/docentes/consulta','docentes'],
 ['/nomenclaturas/consulta','nomenclaturas'],['/moodle/categorias/consulta','moodle'],['/moodle/plantillas/consulta','moodle']]){
 assert.equal(context.check(path,{active:true,permissions:[module]}),true);
 assert.equal(context.check(path,{active:true,permissions:[]}),false);
 assert.equal(context.check(path,{active:false,permissions:[module]}),false);
 assert.equal(context.check(path+'/otro',{active:true,permissions:[module]}),false);
}
console.log('paged-routes: PASS (permisos por módulo, revocación y rutas exactas)');
