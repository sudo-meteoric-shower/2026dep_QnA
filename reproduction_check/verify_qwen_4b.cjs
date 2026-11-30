const modelKey='qwen3_4b_2507';
const dir='Qwen3-4B-Instruct-2507-ONNX';
const label='Qwen3-4B-Instruct-2507';
const graph='onnx/model_q4f16.onnx';

function instrument(html) {
  function replace(anchor, updated) {
    if(!html.includes(anchor)) throw new Error('找不到 Qwen3-4B 对照入口 '+anchor);
    html=html.replace(anchor, updated);
  }
  const dropdown='<option value="qwen3_17b" selected>Qwen3-1.7B</option>';
  replace(dropdown, dropdown+'<option value="'+modelKey+'">'+label+'</option>');
  const catalog='        qwen3_17b:{';
  replace(catalog, '        '+modelKey+':'+JSON.stringify({local:dir,label,file:graph,hiFile:graph,size:'2.89GB'})+',\n'+catalog);
  const load='      return HF.pipeline(task, model.local, options);';
  replace(load, '      if(model.local==='+JSON.stringify(dir)+') {\n'+
    '        options.use_external_data_format=2;\n'+
    '        options.session_options={enableCpuMemArena:false,enableMemPattern:false,graphOptimizationLevel:"disabled"};\n'+
    '      }\n'+load);
  replace('activeModel.llm === "qwen3_17b"', '(activeModel.llm === "qwen3_17b" || activeModel.llm === "'+modelKey+'")');
  replace('String(activeModel.llm).indexOf("qwen3")>=0', 'String(activeModel.llm).indexOf("qwen3")>=0 && activeModel.llm!=="'+modelKey+'"');
  return html;
}
module.exports={instrument};
