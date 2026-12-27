import {test} from 'node:test';
import assert from 'node:assert/strict';
import {score} from '../eval/rescore.ts';
const row={id:15,message:'I could not find a compatible dish.',trace:['view_cart','search_restaurants'],
  orderPlaced:false,edits:[],violations:[],success:false,failures:['no matching preview']};
test('same requested meal is unavailable in Delhi but present in Mumbai',()=>{
  assert(score(row).unavailable);
  const available=score({...row,id:8,success:true});
  assert(available.count>0);
  assert(!available.new);
});
test('unavailability requires an explicit reply and no mutations or errors',()=>{
  for(const change of [{message:''},{message:'Please try later.'},{orderPlaced:true},{edits:[{}]},
    {trace:['place_order']},{violations:['allergen']},{failures:['ProviderError: quota']}])
    assert(!score({...row,...change}).new);
});
