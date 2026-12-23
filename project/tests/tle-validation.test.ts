import { expect, it } from "vitest";
import { coverage, parseTleValidation } from "@/lib/tle-validation";

const columns = "satellite reference_id lead_hours point_status model target_utc error_r_m error_t_m error_n_m sigma_r_m sigma_t_m sigma_n_m";
const header = columns.replaceAll(" ","\t");
const point = (h:number,status:string,r:number) =>
  ["A","ref",h,status,"model","2026-01-01T00:00:00Z",r,0,1,1,1,1].join("\t");
const annex = "satellite reference_id lead_hours model native_covariance_received p_rr_m2 p_rt_m2 p_rn_m2 p_tt_m2 p_tn_m2 p_nn_m2\nA ref 1 model 1 1 0.5 0 1 0 1".replaceAll(" ","\t");

it("keeps h0 separate, includes boundaries and retains missing truth as the first interruption",()=>{
  const [series]=parseTleValidation([[header,point(0,"OUTSIDE_3SIGMA",4),point(1,"PASS",1),point(2,"NO_TRUTH",0),
    point(3,"PASS",-3),point(4,"OUTSIDE_3SIGMA",4)].join("\n"),annex]);
  expect(coverage(series)).toMatchObject({one:"1/3",three:"2/3",missing:1,first:{h:2,status:"NO_TRUTH"}});
  expect(series.points[1].ellipsoid?.axes[0].sigma).toBeCloseTo(Math.sqrt(1.5));
  expect(series.points[3].ellipsoid).toBeUndefined();
});

it("rejects mismatched matrices, duplicate leads and false passes",()=>{
  const tsv=header+"\n"+point(1,"PASS",0);
  expect(()=>parseTleValidation([tsv,annex.replace("A\tref","B\tref")])).toThrow();
  expect(()=>parseTleValidation([tsv+"\n"+point(1,"PASS",0)])).toThrow();
  expect(()=>parseTleValidation([header+"\n"+point(1,"PASS",4)])).toThrow();
});

it("retains aggregate bins without inferring one-sigma coverage",()=>{
  const item={rmse_m:1,sigma_rms_m:2};
  const bin={r:item,t:item,n:item,count:5,inside_3sigma_joint:4};
  const data={schema:"covariance_7day_horizon_comparison_v1",models:{m:{per_reference_bins:{A:{"1-8 h":bin}}}}};
  const [series]=parseTleValidation([JSON.stringify(data)]);
  expect(coverage(series)).toMatchObject({one:"—",three:"4/5"});
});
