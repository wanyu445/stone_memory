'use strict';
function convert(payload){return {schemaVersion:1,conversationId:payload.memoryId,messages:payload.rows.map(row=>({...row})),limitations:['top-level conversationId is the memory scope; row-level source identities are preserved where recorded; legacy rows use stable Core IDs; attachments and tools are unsupported']};}
module.exports={convert};
