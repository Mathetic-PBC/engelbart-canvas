'use strict';
// The Stage ad blocker's stand-ins (2026-12-11): what a blocked analytics or ad script a page calls is answered with, so
// the page does not stop at the call (a link that waits for analytics' hitCallback before it goes, a page that waits for
// googletag.cmd). Written for Engelbart, with the rules that name them; nothing here is taken from uBlock Origin, whose
// stand-ins (resources.json, GPLv3) the first version of the blocker shipped and this one does not.
//
// The rules are `redirect-rule`s: a request is answered by a stand-in only when one of the lists (EasyList, EasyPrivacy)
// already blocks it, so these rules never block anything themselves, and a list's exception still lets it through.
// A blocked request no rule here names is cancelled; one a list names a stand-in for that is not here (`noopjs`,
// `1x1.gif`, `chartbeat.js` …) gets the engine's own empty file of that kind (@ghostery/adblocker, MPL-2.0).

// A call with a field object last (ga('send', …, { hitCallback }), dataLayer.push({ eventCallback })) has its callback
// called soon after, as the real script would once it had sent the hit.
const CALLBACK = 'function later(f){if(typeof f==="function")setTimeout(function(){try{f()}catch(e){}},1)}';

const ANALYTICS = `(function(){"use strict";${CALLBACK}
var name=window.GoogleAnalyticsObject||"ga",before=window[name],noop=function(){};
var tracker={get:noop,set:noop,send:noop};
function ga(){var a=arguments,last=a[a.length-1];
if(typeof a[0]==="function"){try{a[0](tracker)}catch(e){}}
if(last&&typeof last==="object"){later(last.hitCallback);later(last.eventCallback)}}
ga.create=function(){return tracker};ga.getByName=function(){return tracker};ga.getAll=function(){return[tracker]};ga.remove=noop;ga.loaded=true;ga.l=Date.now();
window[name]=ga;
if(before&&before.q&&before.q.length){for(var i=0;i<before.q.length;i++){try{ga.apply(null,before.q[i])}catch(e){}}}})();`;

const TAG_MANAGER = `(function(){"use strict";${CALLBACK}
var layer=window.dataLayer;if(!layer||typeof layer.push!=="function"){layer=window.dataLayer=[]}
function seen(item){if(item&&typeof item==="object"){later(item.eventCallback)}}
var push=layer.push;layer.push=function(){for(var i=0;i<arguments.length;i++)seen(arguments[i]);return push.apply(layer,arguments)};
for(var j=0;j<layer.length;j++)seen(layer[j]);
if(typeof window.ga!=="function"){window.ga=function(){var a=arguments,last=a[a.length-1];if(last&&typeof last==="object")later(last.hitCallback)}}})();`;

const ADSENSE = `(function(){"use strict";window.adsbygoogle={loaded:true,push:function(){}}})();`;

// googletag: every call answers something that can be called again (pubads().setTargeting(…).enableSingleRequest()),
// a get… answers an empty list, and cmd runs what is pushed at once, as the real one does once it is ready.
const PUBLISHER_TAG = `(function(){"use strict";
var none=function(){return chain};
var chain=new Proxy(none,{get:function(t,k){if(typeof k!=="string"||k==="then"||k==="toJSON")return undefined;if(k==="cmd")return cmd;if(k==="apiReady"||k==="pubadsReady")return true;if(/^get/.test(k))return function(){return[]};return none},apply:function(){return chain}});
var before=window.googletag&&window.googletag.cmd,cmd={push:function(){for(var i=0;i<arguments.length;i++){if(typeof arguments[i]==="function"){try{arguments[i]()}catch(e){}}}return 0}};
window.googletag=chain;
if(before&&before.length){cmd.push.apply(null,Array.prototype.slice.call(before))}})();`;

const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; // a transparent 1×1 gif

// In the shape the engine reads (FiltersEngine.updateResources): redirects by name, with the names lists also use.
const RESOURCES = Object.freeze({
  redirects: [
    { name: 'google-analytics_analytics.js', aliases: ['google-analytics.com/analytics.js'], contentType: 'application/javascript', body: ANALYTICS },
    { name: 'googletagmanager_gtm.js', aliases: ['googletagmanager.com/gtm.js'], contentType: 'application/javascript', body: TAG_MANAGER },
    { name: 'googlesyndication_adsbygoogle.js', aliases: ['googlesyndication.com/adsbygoogle.js'], contentType: 'application/javascript', body: ADSENSE },
    { name: 'googletagservices_gpt.js', aliases: ['googletagservices.com/gpt.js'], contentType: 'application/javascript', body: PUBLISHER_TAG },
    { name: 'noop.js', aliases: ['noopjs', 'abp-resource:blank-js'], contentType: 'application/javascript', body: '(function(){})();' },
    { name: 'noop.txt', aliases: ['nooptext'], contentType: 'text/plain', body: '' },
    { name: 'noop.json', aliases: ['noopjson'], contentType: 'application/json', body: '{}' },
    { name: 'noop.css', aliases: [], contentType: 'text/css', body: '' },
    { name: 'noop.html', aliases: ['noopframe'], contentType: 'text/html', body: '<!doctype html><html><head></head><body></body></html>' },
    { name: '1x1.gif', aliases: ['1x1-transparent.gif'], contentType: 'image/gif;base64', body: GIF },
  ],
  scriptlets: [],
});

const RULES = [
  '! Engelbart: stand-ins for scripts the lists already block (redirect-rule never blocks by itself)',
  '||google-analytics.com/analytics.js$script,redirect-rule=google-analytics_analytics.js',
  '||googletagmanager.com/gtm.js$script,redirect-rule=googletagmanager_gtm.js',
  '||googletagmanager.com/gtag/js$script,redirect-rule=googletagmanager_gtm.js',
  '||googlesyndication.com/pagead/js/adsbygoogle.js$script,redirect-rule=googlesyndication_adsbygoogle.js',
  '||securepubads.g.doubleclick.net/tag/js/gpt.js$script,redirect-rule=googletagservices_gpt.js',
  '||googletagservices.com/tag/js/gpt.js$script,redirect-rule=googletagservices_gpt.js',
].join('\n');

const resourcesText = () => JSON.stringify(RESOURCES);

module.exports = { RESOURCES, RULES, resourcesText };
