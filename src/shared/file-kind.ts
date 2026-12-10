/** File classification shared by Context (main) and the Changes/Explorer kind filter (renderer). Path-only, no I/O. */

/** What kind of place a referencing file is, from its path. */
export function referenceKind(path:string):string{
 const name=path.split('/').pop()!,p=path.toLowerCase();
 if(/(^|\/)(tests?|__tests__|spec)\//.test(p)||/\.tests?\//.test(p)||/(tests?|spec)\.\w+$/i.test(name))return 'Tests';
 if(/(controller|endpoint|resolver|route)/i.test(name))return 'Endpoints';
 if(/(usecase|use-case|handler|command|query|interactor)/i.test(name))return 'Use cases';
 if(/(consumer|listener|subscriber|job|worker|scheduler)/i.test(name))return 'Consumers & jobs';
 if(/validator/i.test(name))return 'Validators';
 if(/(repository|dbcontext|configuration\.cs$|migration|store)/i.test(name)||/(persistence|infrastructure\/data)/.test(p))return 'Data access';
 if(/(mapper|mapping|profile|converter)/i.test(name))return 'Mappings';
 if(/(servicecollection|registration|module\.|startup|program\.|dependencyinjection|extensions\.cs$)/i.test(name))return 'Registration';
 if(/(component|page|view|\.html$)/i.test(name))return 'UI';
 if(/(service|manager|provider|client|finder|factory|facade)/i.test(name))return 'Services';
 if(/(dto|model|entity|request|response|contract|event|message)/i.test(name))return 'Models & contracts';
 return 'Other';
}
/** File kind for the kind filter: from the file name/path first, then the agent's or quick summary's role. */
export function fileKind(path:string,role?:string):string{
 const kind=referenceKind(path);
 if(kind==='Data access'&&/(^|[\/.])domain([\/.]|$)|\/models?\//i.test(path)&&!/persistence|repositor|dbcontext/i.test(path))return 'Models & contracts';
 if(kind!=='Other')return kind;
 if(/(^|\/)(domain|models?|entities|dtos?|contracts?)\//i.test(path))return 'Models & contracts';
 return ({Test:'Tests',Service:'Services','UI / API':'Endpoints',Model:'Models & contracts',Contract:'Models & contracts',Data:'Data access',Config:'Configuration'} as Record<string,string>)[role??'']??(/\.(md|txt|adoc)$/i.test(path)?'Docs':/\.(json|ya?ml|xml|csproj|props|config|toml|ini)$/i.test(path)?'Configuration':'Other');
}
