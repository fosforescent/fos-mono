import FosNat
import FosList

namespace Fos.Core.Parallel
variable [Core]

def byteRecord (bytes : List UInt8) : Node :=
  indexedRecord (fun byte => numeral byte.toNat) bytes

def stringRecord (s : String) : Node := byteRecord s.toUTF8.data.toList

theorem byteRecord_cons (b : UInt8) (bs : List UInt8) :
    RecordCons (numeral b.toNat) (byteRecord bs) (byteRecord (b :: bs)) := by
  exact indexedRecord_cons (fun byte : UInt8 => numeral byte.toNat) b bs

theorem stringRecord_field (s : String) (v : Node) (k : Nat) :
    Has (stringRecord s) v (index k) ↔
      ∃ byte, s.toUTF8.data.toList[k]? = some byte ∧ v = numeral byte.toNat := by
  simp only [stringRecord, byteRecord, indexedRecord, has_ofRows, List.mem_map]
  constructor
  · rintro ⟨⟨byte, offset⟩, member, eq⟩
    obtain ⟨value, key⟩ := Prod.mk.inj eq
    cases index_injective key
    exact ⟨byte, List.mem_zipIdx_iff_getElem?.mp member, value.symm⟩
  · rintro ⟨byte, lookup, rfl⟩
    exact ⟨(byte, k), List.mem_zipIdx_iff_getElem?.mpr lookup, rfl⟩

theorem stringRecord_empty : stringRecord "" = empty := by
  apply Core.ext
  intro l r
  simp only [stringRecord, byteRecord, show "".toUTF8.data.toList = [] by decide]
  change Has (ofRows []) l r ↔ Has empty l r
  simp [has_ofRows, has_zero]

example : stringRecord "é" = pairOf (numeral 195) (numeral 169) := by
  simp only [stringRecord, byteRecord, show "é".toUTF8.data.toList = [195, 169] by decide]
  rfl

theorem stringRecord_injective {s t : String} (eq : stringRecord s = stringRecord t) : s = t := by
  have same (k : Nat) (b : UInt8) : s.toUTF8.data.toList[k]? = some b ↔ t.toUTF8.data.toList[k]? = some b := by
    have lookup (u : String) : Has (stringRecord u) (numeral b.toNat) (index k) ↔
        u.toUTF8.data.toList[k]? = some b := by
      rw [stringRecord_field]
      constructor
      · rintro ⟨byte, found, value⟩
        exact (UInt8.toNat_inj.mp (numeral_injective value)) ▸ found
      · exact fun found => ⟨b, found, rfl⟩
    rw [← lookup, ← lookup, eq]
  have bytes : s.toUTF8.data.toList = t.toUTF8.data.toList := by
    apply List.ext_getElem?
    intro k
    cases hs : s.toUTF8.data.toList[k]? with
    | some b => exact ((same k b).mp hs).symm
    | none =>
      cases ht : t.toUTF8.data.toList[k]? with
      | none => rfl
      | some b => exact hs.symm.trans ((same k b).mpr ht)
  apply String.toByteArray_inj.mp
  exact ByteArray.ext_iff.mpr (Array.toList_inj.mp bytes)

end Fos.Core.Parallel

namespace Fos.ObservationModel
open Core Parallel
noncomputable local instance : Core := model

noncomputable def stringCons (c : Char) (tail : NodeClass) : NodeClass :=
  (String.singleton c).toUTF8.data.toList.foldr (fun byte => recordCons (numeral byte.toNat)) tail

theorem stringCons_spec (c : Char) (s : String) :
    stringCons c (stringRecord s) = stringRecord (String.singleton c ++ s) := by
  have prepend (xs ys : List UInt8) :
      xs.foldr (fun byte => recordCons (numeral byte.toNat)) (byteRecord ys) = byteRecord (xs ++ ys) := by
    induction xs with
    | nil => rfl
    | cons b bs ih =>
      rw [List.foldr_cons, ih, List.cons_append]
      exact (recordCons_spec _ _).unique (byteRecord_cons _ _)
  simpa only [stringCons, stringRecord, String.toUTF8_eq_toByteArray, String.toByteArray_append,
    ByteArray.toList_data_append] using prepend (String.singleton c).toUTF8.data.toList s.toUTF8.data.toList

end Fos.ObservationModel
