// Optional NAS-local human holdout scoring. Never inferred from rule-domain self matching.
import{normalizeDqiDomain}from'./dqi-readonly-adapter.mjs';
export function validateIndependentLabels(value){
 if(value?.format!=='dqi-independent-holdout-v1'||value.independent_holdout!==true||value.source_assisted!==false||value.synthetic!==false||!Array.isArray(value.rows)||!value.rows.length||value.rows.length>50000)throw Error('independent human holdout attestation required');
 const seen=new Set();return value.rows.map(row=>{const domain=normalizeDqiDomain(row.domain);if(!domain||seen.has(domain)||!['resolved','unmatched','ambiguous'].includes(row.expected_status)||!['reviewer','source_reference','reviewed_at'].every(k=>typeof row[k]==='string'&&row[k].trim())||!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(row.reviewed_at)||!Number.isFinite(Date.parse(row.reviewed_at))||row.expected_status==='resolved'&&(!row.expected_service||!row.expected_entity_type))throw Error('incomplete or duplicate independent label');seen.add(domain);return{...row,domain};});
}
export function scoreIndependentLabels(labels,names,results,previousResults=null){
 const input=new Map(names.map((name,i)=>[normalizeDqiDomain(name),i]));let reviewed=0,correct=0,predicted=0,correctPredicted=0,negative=0,falsePositive=0,changedLabeled=0,changedWrong=0;
 for(const label of labels){const i=input.get(label.domain);if(i===undefined)continue;const result=results[i];reviewed++;const exact=result.status===label.expected_status&&(result.status!=='resolved'||result.primary_service===label.expected_service&&result.primary_entity_type===label.expected_entity_type);if(exact)correct++;
  if(result.status==='resolved'){predicted++;if(exact)correctPredicted++;}if(label.expected_status==='unmatched'){negative++;if(result.status==='resolved')falsePositive++;}
  const old=previousResults?.[i];if(old&&result.status==='resolved'&&(old.status!==result.status||old.primary_service!==result.primary_service||old.primary_entity_type!==result.primary_entity_type)){changedLabeled++;if(!exact)changedWrong++;}
 }
 const fraction=(n,d)=>d?Math.round(n/d*100000)/1000:null;
 return{status:'COMPUTED_FROM_OPERATOR_SUPPLIED_HOLDOUT',reviewed,correct,predicted_resolved:predicted,precision_pct:fraction(correctPredicted,predicted),negative_labels:negative,false_positive: falsePositive,false_positive_pct:fraction(falsePositive,negative),changed_labeled_predictions:changedLabeled,new_rule_misassignment:changedWrong,new_rule_misassignment_pct:fraction(changedWrong,changedLabeled),limitation:'Operator attests independence and label truth; tool does not certify real-QNAP origin or automatically grant PASS. No domains or reviewer names in this summary.'};
}
