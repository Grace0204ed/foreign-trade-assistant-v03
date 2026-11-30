(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.AuthorizationBoundary=api;})(globalThis,function(){
 'use strict';
 const excluded=new Set(['company','payment','paymentCondition','paymentMethod','deliveryTime','shipping','tradeTerm','originPort','port','destinationPort','route','transportMethod','containerType','afterSales','warranty','notes','qty','unitPrice','currency','totalAmount','amount','billingUnit','bank','bankAccountId','selectedBankAccount','bankAccount','walletAddress','contractAmount','salesContractId','salesContractNumber','orderRate','fixedCommission','showCommission','vesselName','voyageNo','containerNo','sealNo','shipmentDate','estimatedArrival','billOfLadingNo','namedPlace']);
 const forbidden=key=>excluded.has(key)||/^transport[A-Z]/.test(key||'');
 function cleanConfig(config){if(!config)return config;for(const [block,fields]of Object.entries(config.blocks||{}))if(Array.isArray(fields))config.blocks[block]=fields.filter(f=>!forbidden(f.fieldKey||f.key));delete config.itemSchemas;config.authorizationBoundaryVersion=1;return config;}
 function cleanSettings(settings){for(const key of ['agency','authorization'])if(settings.documentConfigs?.[key])cleanConfig(settings.documentConfigs[key]);return settings;}
 return {forbidden,cleanConfig,cleanSettings};
});
