/-
  diff-oracle.lean — CI Differential Test Oracle Running Verified `FosFinite.evalClassified`
  Reads tab-separated test specifications from stdin:
    name \t depth \t fuel \t env_sexp \t expr_sexp \t policy_spec \t func_slots_spec
  and emits:
    name \t status_tag \t canonical_witness_sigs
  for direct bit-for-bit parity checking against `shared/kernel/witness_eval.rs`.
-/

import FosFinite

open Fos.Core.Finite

partial def fnodeToSexp (n : FNode) : String :=
  let rows := (fRows n).map fun (l, r) => "(" ++ fnodeToSexp l ++ "," ++ fnodeToSexp r ++ ")"
  "[" ++ String.intercalate ";" rows ++ "]"

partial def parseNodeAux (chars : Array Char) (pos : Nat) : Except String (FNode × Nat) := do
  if h : pos < chars.size then
    if chars[pos] != '[' then throw s!"expected '[' at {pos}"
    let mut p := pos + 1
    if h2 : p < chars.size then
      if chars[p] == ']' then
        return (ofFRows [], p + 1)
    let mut rows : List (FNode × FNode) := []
    let mut done := false
    while !done do
      if hp : p < chars.size then
        if chars[p] != '(' then throw s!"expected '(' at {p}"
        let (l, p1) ← parseNodeAux chars (p + 1)
        if hp1 : p1 < chars.size then
          if chars[p1] != ',' then throw s!"expected ',' at {p1}"
          let (r, p2) ← parseNodeAux chars (p1 + 1)
          if hp2 : p2 < chars.size then
            if chars[p2] != ')' then throw s!"expected ')' at {p2}"
            rows := rows ++ [(l, r)]
            p := p2 + 1
            if hp3 : p < chars.size then
              if chars[p] == ';' then
                p := p + 1
              else if chars[p] == ']' then
                p := p + 1
                done := true
              else
                throw s!"expected ';' or ']' at {p}"
            else throw "unexpected EOF after ')'"
          else throw "unexpected EOF before ')'"
        else throw "unexpected EOF before ','"
      else throw "unexpected EOF in node"
    return (ofFRows rows, p)
  else
    throw s!"unexpected EOF at {pos}"

def parseSexp (s : String) : Except String FNode := do
  let chars := s.toList.toArray
  let (n, p) ← parseNodeAux chars 0
  if p != chars.size then throw s!"trailing input at {p}"
  return n

def formatScopeStep : FScopeStep → String
  | .rowL k      => s!"L{k}"
  | .rowR k      => s!"R{k}"
  | .chainProj i => s!"P{i}"
  | .chainHead i => s!"H{i}"

def formatScopePath (p : FScopePath) : String :=
  String.intercalate "." (p.map formatScopeStep)

def sortStrings (xs : List String) : List String :=
  xs.mergeSort (fun a b => a ≤ b)

def dedupStrings (xs : List String) : List String :=
  (xs.foldl (fun acc s => if acc.contains s then acc else s :: acc) []).reverse

def canonicalWitnessSigs (ws : List TraceOut) : String :=
  let sigs := ws.map fun (out, evs) =>
    let evStrs := sortStrings (evs.map fun e =>
      s!"{formatScopePath e.actPath}@{fnodeToSexp e.env}:{fnodeToSexp e.slot}:{e.rowIdx}")
    s!"{fnodeToSexp out}#{String.intercalate "," evStrs}"
  String.intercalate "|" (dedupStrings (sortStrings sigs))

def parsePolicyEntries (env : FNode) (spec : String) :
    Except String (List (FNode × ResourceBounds)) := do
  if spec.isEmpty || spec == "-" then return []
  let parts := spec.splitOn "|"
  let mut out : List (FNode × ResourceBounds) := []
  for part in parts do
    let fields := part.splitOn ":"
    match fields with
    | [slotStr, minStr, maxStr] =>
      let slot ← parseSexp slotStr
      let minUse := minStr.toNat!
      let maxUse : Option Nat := if maxStr == "-" then none else some maxStr.toNat!
      out := out ++ [(slot, ⟨minUse, maxUse⟩)]
    | _ => throw s!"bad policy entry: {part}"
  let _ := env
  return out

def parseFuncSlots (spec : String) : Except String (List FNode) := do
  if spec.isEmpty || spec == "-" then return []
  let parts := spec.splitOn "|"
  let mut out : List FNode := []
  for part in parts do
    let n ← parseSexp part
    out := out ++ [n]
  return out

def statusTag : EvalStatus → String
  | .terminated _          => "terminated"
  | .suspended _           => "suspended"
  | .budgetExhausted _     => "budgetExhausted"
  | .rejectedByConstraints => "rejectedByConstraints"
  | .inconsistentWorkspace => "inconsistentWorkspace"

def statusSigs : EvalStatus → String
  | .terminated ws         => canonicalWitnessSigs ws
  | .suspended ws          => canonicalWitnessSigs ws
  | .budgetExhausted ws    => canonicalWitnessSigs ws
  | .rejectedByConstraints => ""
  | .inconsistentWorkspace => ""

def runLine (line : String) : IO Unit := do
  if line.trimAscii.isEmpty then return
  let cols := line.splitOn "\t"
  match cols with
  | [name, dStr, fuelStr, envStr, exprStr, polStr, funcStr] =>
    let d := dStr.toNat!
    let fuel := fuelStr.toNat!
    let env ← IO.ofExcept (parseSexp envStr)
    let expr ← IO.ofExcept (parseSexp exprStr)
    let entries ← IO.ofExcept (parsePolicyEntries env polStr)
    let funcSlots ← IO.ofExcept (parseFuncSlots funcStr)
    let pol : LinearPolicy := fun e s =>
      if e == env then
        match entries.find? (fun p => p.1 == s) with
        | some (_, b) => some b
        | none        => none
      else none
    let obs := entries.map fun (s, _) => (env, s)
    let st := evalClassified d fuel pol obs funcSlots env expr
    IO.println s!"{name}\t{statusTag st}\t{statusSigs st}"
  | _ => throw (IO.userError s!"malformed line: {line}")

def main : IO Unit := do
  let stdin ← IO.getStdin
  let content ← stdin.readToEnd
  for line in content.splitOn "\n" do
    runLine line
