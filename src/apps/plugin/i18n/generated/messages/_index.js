/* eslint-disable */
import { getLocale, experimentalStaticLocale } from "../runtime.js"

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Common_CancelInputs */
/** @typedef {{}} Common_CloseInputs */
/** @typedef {{}} Common_CollapseInputs */
/** @typedef {{}} Common_CopyInputs */
/** @typedef {{}} Common_CurrentInputs */
/** @typedef {{}} Common_DefaultInputs */
/** @typedef {{}} Common_ExportInputs */
/** @typedef {{}} Common_InstallInputs */
/** @typedef {{}} Common_InstallingInputs */
/** @typedef {{}} Common_LocalInputs */
/** @typedef {{}} Common_Local_CliInputs */
/** @typedef {{}} Common_NoneInputs */
/** @typedef {{}} Common_OffInputs */
/** @typedef {{}} Common_OfflineInputs */
/** @typedef {{}} Common_OnInputs */
/** @typedef {{}} Common_Operation_FailedInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Common_Paired_EnvInputs */
/** @typedef {{}} Common_RefreshInputs */
/** @typedef {{}} Common_RemoveInputs */
/** @typedef {{}} Common_RepairInputs */
/** @typedef {{}} Common_RetryInputs */
/** @typedef {{}} Common_SaveInputs */
/** @typedef {{}} Common_SettingsInputs */
/** @typedef {{}} Common_SubmittingInputs */
/** @typedef {{}} Common_SyncingInputs */
/** @typedef {{}} Common_TestInputs */
/** @typedef {{}} Common_TestingInputs */
/** @typedef {{}} Common_UndoInputs */
/** @typedef {{}} Common_Unknown_TimeInputs */
/** @typedef {{}} Common_UnsavedInputs */
/** @typedef {{}} Common_UpgradeInputs */
/** @typedef {{}} Common_UpgradingInputs */
/** @typedef {{}} Delegation_AcceptInputs */
/** @typedef {{}} Delegation_AcceptedInputs */
/** @typedef {{}} Delegation_Allow_RepoInputs */
/** @typedef {{}} Delegation_Comp_Command_FallbackInputs */
/** @typedef {{}} Delegation_Comp_Command_LabelInputs */
/** @typedef {{ sha: NonNullable<unknown> }} Delegation_Comp_Git_Revert_DetailInputs */
/** @typedef {{}} Delegation_Comp_Git_Revert_LabelInputs */
/** @typedef {{}} Delegation_Comp_Manual_FallbackInputs */
/** @typedef {{}} Delegation_Comp_Manual_LabelInputs */
/** @typedef {{ fileName: NonNullable<unknown> }} Delegation_Copied_DemoInputs */
/** @typedef {{}} Delegation_Copy_CodeInputs */
/** @typedef {{}} Delegation_Custom_Script_LabelInputs */
/** @typedef {{}} Delegation_Custom_Script_Path_AriaInputs */
/** @typedef {{}} Delegation_Custom_Tz_LabelInputs */
/** @typedef {{}} Delegation_Custom_Tz_OptionInputs */
/** @typedef {{}} Delegation_Custom_Tz_PlaceholderInputs */
/** @typedef {{}} Delegation_Demo_HideInputs */
/** @typedef {{ path: NonNullable<unknown> }} Delegation_Demo_Hint_SaveInputs */
/** @typedef {{}} Delegation_Demo_Holiday_LabelInputs */
/** @typedef {{}} Delegation_Demo_Holiday_SummaryInputs */
/** @typedef {{ summary: NonNullable<unknown> }} Delegation_Demo_ProtocolInputs */
/** @typedef {{ fileName: NonNullable<unknown> }} Delegation_Demo_Save_Failed_CopiedInputs */
/** @typedef {{ fileName: NonNullable<unknown> }} Delegation_Demo_SavedInputs */
/** @typedef {{}} Delegation_Demo_ShowInputs */
/** @typedef {{}} Delegation_Demo_Weekend_LabelInputs */
/** @typedef {{}} Delegation_Demo_Weekend_SummaryInputs */
/** @typedef {{}} Delegation_Drawer_CloseInputs */
/** @typedef {{}} Delegation_Drawer_HintInputs */
/** @typedef {{}} Delegation_Drawer_TitleInputs */
/** @typedef {{ tz: NonNullable<unknown> }} Delegation_Err_Invalid_TzInputs */
/** @typedef {{}} Delegation_Err_Window_FormatInputs */
/** @typedef {{}} Delegation_Err_Window_RangeInputs */
/** @typedef {{}} Delegation_Err_Window_SameInputs */
/** @typedef {{}} Delegation_Fill_PathInputs */
/** @typedef {{}} Delegation_Footer_BtnInputs */
/** @typedef {{}} Delegation_Footer_Btn_TipInputs */
/** @typedef {{}} Delegation_Footer_Go_OnlineInputs */
/** @typedef {{}} Delegation_Footer_Go_Online_TipInputs */
/** @typedef {{}} Delegation_Footer_RevokeInputs */
/** @typedef {{}} Delegation_Footer_Revoke_TipInputs */
/** @typedef {{}} Delegation_Footer_RevokingInputs */
/** @typedef {{}} Delegation_Grant_BtnInputs */
/** @typedef {{}} Delegation_Grant_FailedInputs */
/** @typedef {{}} Delegation_GrantedInputs */
/** @typedef {{ count: NonNullable<unknown> }} Delegation_Granted_Partial_TitleInputs */
/** @typedef {{ count: NonNullable<unknown>, hosts: NonNullable<unknown> }} Delegation_Granted_With_SkipsInputs */
/** @typedef {{}} Delegation_GrantingInputs */
/** @typedef {{ count: NonNullable<unknown> }} Delegation_Pending_CountInputs */
/** @typedef {{}} Delegation_Pending_TitleInputs */
/** @typedef {{}} Delegation_Quiet_Window_LabelInputs */
/** @typedef {{}} Delegation_Reason_Disabled_In_RepoInputs */
/** @typedef {{ leaseId: NonNullable<unknown>, remaining: NonNullable<unknown>, max: NonNullable<unknown> }} Delegation_Reason_Lease_ActiveInputs */
/** @typedef {{ leaseId: NonNullable<unknown>, used: NonNullable<unknown>, max: NonNullable<unknown> }} Delegation_Reason_Lease_Budget_ExhaustedInputs */
/** @typedef {{}} Delegation_Reason_Online_DefaultInputs */
/** @typedef {{}} Delegation_Reason_PausedInputs */
/** @typedef {{}} Delegation_Reason_Pep_BlockedInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Delegation_Reason_Pep_Invalid_PathInputs */
/** @typedef {{ rules: NonNullable<unknown> }} Delegation_Reason_Pep_L2_RiskInputs */
/** @typedef {{ paths: NonNullable<unknown> }} Delegation_Reason_Pep_Outside_Allowed_PathsInputs */
/** @typedef {{ start: NonNullable<unknown>, end: NonNullable<unknown>, timezone: NonNullable<unknown> }} Delegation_Reason_Quiet_WindowInputs */
/** @typedef {{}} Delegation_Reason_Script_OnlineInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Delegation_Reason_Script_Online_DetailInputs */
/** @typedef {{}} Delegation_Reason_Script_RestingInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Delegation_Reason_Script_Resting_DetailInputs */
/** @typedef {{}} Delegation_Repo_HintInputs */
/** @typedef {{}} Delegation_Review_Accept_OkInputs */
/** @typedef {{}} Delegation_Review_FailedInputs */
/** @typedef {{}} Delegation_Review_Rollback_OkInputs */
/** @typedef {{}} Delegation_Revoke_FailedInputs */
/** @typedef {{}} Delegation_RevokedInputs */
/** @typedef {{}} Delegation_RollbackInputs */
/** @typedef {{}} Delegation_Rolled_BackInputs */
/** @typedef {{}} Delegation_Save_FileInputs */
/** @typedef {{}} Delegation_Scope_GlobalInputs */
/** @typedef {{}} Delegation_Scope_RepoInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Delegation_Script_ErrInputs */
/** @typedef {{}} Delegation_Script_Err_FallbackInputs */
/** @typedef {{ state: NonNullable<unknown> }} Delegation_Script_OkInputs */
/** @typedef {{ state: NonNullable<unknown>, reason: NonNullable<unknown> }} Delegation_Script_Ok_ReasonInputs */
/** @typedef {{}} Delegation_Script_State_DefaultInputs */
/** @typedef {{}} Delegation_Script_State_OnlineInputs */
/** @typedef {{}} Delegation_Script_State_RestingInputs */
/** @typedef {{}} Delegation_Script_Test_FailedInputs */
/** @typedef {{}} Delegation_Script_TestingInputs */
/** @typedef {{}} Delegation_Script_UnconfiguredInputs */
/** @typedef {{}} Delegation_Script_UntestedInputs */
/** @typedef {{}} Delegation_Section_TitleInputs */
/** @typedef {{}} Delegation_Summary_Custom_ScriptInputs */
/** @typedef {{}} Delegation_Summary_No_WindowInputs */
/** @typedef {{}} Delegation_Summary_Repo_Allowed_InheritInputs */
/** @typedef {{ window: NonNullable<unknown> }} Delegation_Summary_Repo_Allowed_WindowInputs */
/** @typedef {{}} Delegation_Summary_Repo_DisabledInputs */
/** @typedef {{}} Delegation_Summary_Temp_LeaseInputs */
/** @typedef {{}} Delegation_Sync_RemoteInputs */
/** @typedef {{}} Delegation_Ttl_2hInputs */
/** @typedef {{}} Delegation_Ttl_4hInputs */
/** @typedef {{}} Delegation_Ttl_8hInputs */
/** @typedef {{}} Delegation_Ttl_Until_0900Inputs */
/** @typedef {{ label: NonNullable<unknown> }} Delegation_Tz_CurrentInputs */
/** @typedef {{}} Delegation_Tz_LabelInputs */
/** @typedef {{ label: NonNullable<unknown> }} Delegation_Tz_LocalInputs */
/** @typedef {{}} Footer_Pause_DispatchInputs */
/** @typedef {{}} Footer_Resume_DispatchInputs */
/** @typedef {{ caseId: NonNullable<unknown>, sha7: NonNullable<unknown> }} Gate_Notify_Carry_Forward_BodyInputs */
/** @typedef {{ sha7: NonNullable<unknown> }} Gate_Notify_Carry_Forward_TitleInputs */
/** @typedef {{}} Gate_Notify_Delegation_Conflict_Blocking_TitleInputs */
/** @typedef {{}} Gate_Notify_Delegation_Conflict_Enforcing_TitleInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Notify_Global_Relaxed_BodyInputs */
/** @typedef {{}} Gate_Notify_Global_Relaxed_TitleInputs */
/** @typedef {{}} Gate_Notify_Invalid_Global_TitleInputs */
/** @typedef {{ error: NonNullable<unknown>, path: NonNullable<unknown> }} Gate_Notify_Invalid_Layer_BodyInputs */
/** @typedef {{ error: NonNullable<unknown> }} Gate_Notify_Invalid_Policy_Allow_BodyInputs */
/** @typedef {{}} Gate_Notify_Invalid_Policy_Allow_TitleInputs */
/** @typedef {{}} Gate_Notify_Invalid_Primary_TitleInputs */
/** @typedef {{}} Gate_Notify_Multi_Layer_TitleInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Notify_Primary_Relaxed_BodyInputs */
/** @typedef {{}} Gate_Notify_Primary_Relaxed_TitleInputs */
/** @typedef {{ path: NonNullable<unknown> }} Gate_Notify_Retired_Enforce_BodyInputs */
/** @typedef {{}} Gate_Notify_Retired_Key_TitleInputs */
/** @typedef {{ path: NonNullable<unknown> }} Gate_Notify_Retired_Reviewer_Family_BodyInputs */
/** @typedef {{}} Gate_Policy_Err_Default_MissingInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Policy_Err_Delegation_ConflictInputs */
/** @typedef {{ path: NonNullable<unknown>, keys: NonNullable<unknown> }} Gate_Policy_Err_Forbidden_Repo_KeysInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Policy_Err_Invalid_ConfigInputs */
/** @typedef {{ path: NonNullable<unknown>, timezone: NonNullable<unknown> }} Gate_Policy_Err_Invalid_TimezoneInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Policy_Err_IoInputs */
/** @typedef {{ path: NonNullable<unknown> }} Gate_Policy_Err_L2_Human_RemovedInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Policy_Err_Merged_ConfigInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Policy_Err_Merged_GlobalInputs */
/** @typedef {{ path: NonNullable<unknown>, detail: NonNullable<unknown> }} Gate_Policy_Err_YamlInputs */
/** @typedef {{ role: NonNullable<unknown>, prev: NonNullable<unknown>, next: NonNullable<unknown> }} Gate_Relax_Cross_FamilyInputs */
/** @typedef {{}} Gate_Relax_Delegation_EnabledInputs */
/** @typedef {{}} Gate_Relax_Delegation_Paths_BroadenedInputs */
/** @typedef {{}} Gate_Relax_Delegation_Paths_RemovedInputs */
/** @typedef {{}} Gate_Relax_L2_HumanInputs */
/** @typedef {{}} Gate_Relax_L2_RulesInputs */
/** @typedef {{}} Gate_Relax_Skip_RuleInputs */
/** @typedef {{}} Guidance_Action_Hint_DisabledInputs */
/** @typedef {{ id: NonNullable<unknown> }} Guidance_Action_Hint_InstallInputs */
/** @typedef {{}} Guidance_Action_Hint_Needs_TrustInputs */
/** @typedef {{ id: NonNullable<unknown> }} Guidance_Action_Hint_PartialInputs */
/** @typedef {{}} Guidance_Action_Hint_PausedInputs */
/** @typedef {{ active: NonNullable<unknown>, supported: NonNullable<unknown> }} Guidance_Badge_Active_RatioInputs */
/** @typedef {{}} Guidance_Badge_LoadingInputs */
/** @typedef {{}} Guidance_Badge_Not_InstalledInputs */
/** @typedef {{}} Guidance_Badge_OffInputs */
/** @typedef {{}} Guidance_Badge_UnavailableInputs */
/** @typedef {{}} Guidance_Card_DescInputs */
/** @typedef {{}} Guidance_Card_TitleInputs */
/** @typedef {{}} Guidance_Enable_SwitchInputs */
/** @typedef {{}} Guidance_Install_AllInputs */
/** @typedef {{}} Guidance_Load_FailedInputs */
/** @typedef {{}} Guidance_Loading_SkeletonInputs */
/** @typedef {{}} Guidance_No_AgentsInputs */
/** @typedef {{}} Guidance_Off_OkInputs */
/** @typedef {{}} Guidance_On_OkInputs */
/** @typedef {{}} Guidance_Reason_ActiveInputs */
/** @typedef {{}} Guidance_Reason_DisabledInputs */
/** @typedef {{}} Guidance_Reason_Needs_TrustInputs */
/** @typedef {{}} Guidance_Reason_Not_InstalledInputs */
/** @typedef {{ installed: NonNullable<unknown>, total: NonNullable<unknown> }} Guidance_Reason_PartialInputs */
/** @typedef {{}} Guidance_Reason_PausedInputs */
/** @typedef {{}} Guidance_Reason_UnsupportedInputs */
/** @typedef {{}} Guidance_Refresh_LabelInputs */
/** @typedef {{}} Guidance_Remove_AllInputs */
/** @typedef {{}} Guidance_RemovingInputs */
/** @typedef {{}} Guidance_State_ActiveInputs */
/** @typedef {{}} Guidance_State_Disabled_By_UserInputs */
/** @typedef {{}} Guidance_State_Needs_TrustInputs */
/** @typedef {{}} Guidance_State_Not_InstalledInputs */
/** @typedef {{}} Guidance_State_PartialInputs */
/** @typedef {{}} Guidance_State_Paused_By_SwitchInputs */
/** @typedef {{}} Guidance_State_UnsupportedInputs */
/** @typedef {{}} Guidance_Update_FailedInputs */
/** @typedef {{}} Guidance_UpdatedInputs */
/** @typedef {{ label: NonNullable<unknown> }} Header_Host_OfflineInputs */
/** @typedef {{}} Header_Host_Select_LabelInputs */
/** @typedef {{}} Header_Refresh_TipInputs */
/** @typedef {{}} Header_Settings_Back_TipInputs */
/** @typedef {{}} Header_Settings_Open_TipInputs */
/** @typedef {{}} Header_Status_ActiveInputs */
/** @typedef {{}} Header_Status_ConnectingInputs */
/** @typedef {{}} Header_Status_DelegatedInputs */
/** @typedef {{ rem: NonNullable<unknown> }} Header_Status_Delegated_RemInputs */
/** @typedef {{}} Header_Status_DisconnectedInputs */
/** @typedef {{}} Header_Status_OfflineInputs */
/** @typedef {{}} Header_Status_PausedInputs */
/** @typedef {{}} Lang_AutoInputs */
/** @typedef {{}} Lang_EnInputs */
/** @typedef {{}} Lang_LabelInputs */
/** @typedef {{}} Lang_Zh_CnInputs */
/** @typedef {{}} Notice_Badge_DisabledInputs */
/** @typedef {{}} Notice_Badge_EnabledInputs */
/** @typedef {{}} Notice_Badge_FailedInputs */
/** @typedef {{}} Notice_Badge_Style_UpdatedInputs */
/** @typedef {{}} Notice_Cli_Install_BtnInputs */
/** @typedef {{}} Notice_Cli_Missing_TextInputs */
/** @typedef {{ host: NonNullable<unknown> }} Notice_Cli_Missing_TitleInputs */
/** @typedef {{ host: NonNullable<unknown> }} Notice_Cli_Outdated_TitleInputs */
/** @typedef {{}} Notice_Cli_ReinstalledInputs */
/** @typedef {{}} Notice_Cli_UpdatedInputs */
/** @typedef {{}} Notice_Conflict_OverwriteInputs */
/** @typedef {{}} Notice_Conflict_ReloadedInputs */
/** @typedef {{}} Notice_Conflict_Up_To_DateInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Notice_Copy_FailedInputs */
/** @typedef {{}} Notice_Copy_No_ClipboardInputs */
/** @typedef {{ host: NonNullable<unknown> }} Notice_Host_Conn_Error_TitleInputs */
/** @typedef {{}} Notice_Host_Switch_PausedInputs */
/** @typedef {{}} Notice_Jump_FailedInputs */
/** @typedef {{}} Notice_Load_FailedInputs */
/** @typedef {{}} Notice_Models_FailedInputs */
/** @typedef {{}} Notice_Open_File_FailedInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Notice_Partial_Save_FailedInputs */
/** @typedef {{}} Notice_Pause_FailedInputs */
/** @typedef {{}} Notice_Paused_OffInputs */
/** @typedef {{}} Notice_Paused_OnInputs */
/** @typedef {{}} Notice_Policy_Error_TitleInputs */
/** @typedef {{}} Notice_SavedInputs */
/** @typedef {{}} Notice_Saved_OverwriteInputs */
/** @typedef {{ clock: NonNullable<unknown> }} Notice_Stale_Lead_NeverInputs */
/** @typedef {{ clock: NonNullable<unknown> }} Notice_Stale_Lead_PriorInputs */
/** @typedef {{ lead: NonNullable<unknown>, host: NonNullable<unknown> }} Notice_Stale_ReconnectingInputs */
/** @typedef {{}} Notice_Stale_Title_NeverInputs */
/** @typedef {{ clock: NonNullable<unknown> }} Notice_Stale_Title_PriorInputs */
/** @typedef {{ lead: NonNullable<unknown>, err: NonNullable<unknown> }} Notice_Stale_With_ErrInputs */
/** @typedef {{}} Notice_Update_Check_DoneInputs */
/** @typedef {{}} Notice_Update_Check_FailedInputs */
/** @typedef {{ effort: NonNullable<unknown> }} Policy_Action_Deep_EffortInputs */
/** @typedef {{ effort: NonNullable<unknown> }} Policy_Action_Fast_EffortInputs */
/** @typedef {{}} Policy_Action_HumanInputs */
/** @typedef {{}} Policy_Action_No_ModelInputs */
/** @typedef {{}} Policy_Action_SkipInputs */
/** @typedef {{}} Policy_Action_StandardInputs */
/** @typedef {{ effort: NonNullable<unknown> }} Policy_Action_Standard_EffortInputs */
/** @typedef {{}} Policy_Cond_AndInputs */
/** @typedef {{}} Policy_Cond_CustomInputs */
/** @typedef {{}} Policy_Cond_DefaultInputs */
/** @typedef {{}} Policy_Cond_Docs_OnlyInputs */
/** @typedef {{}} Policy_Cond_Event_ArbitrateInputs */
/** @typedef {{}} Policy_Cond_Event_DecideInputs */
/** @typedef {{ event: NonNullable<unknown> }} Policy_Cond_Event_OtherInputs */
/** @typedef {{}} Policy_Cond_Event_PlanInputs */
/** @typedef {{}} Policy_Cond_Event_ReviewInputs */
/** @typedef {{}} Policy_Cond_Key_PathsInputs */
/** @typedef {{}} Policy_Cond_Lines_EqInputs */
/** @typedef {{}} Policy_Cond_Lines_GtInputs */
/** @typedef {{}} Policy_Cond_Lines_GteInputs */
/** @typedef {{}} Policy_Cond_Lines_LtInputs */
/** @typedef {{}} Policy_Cond_Lines_LteInputs */
/** @typedef {{ expr: NonNullable<unknown> }} Policy_Cond_Lines_OtherInputs */
/** @typedef {{ op: NonNullable<unknown>, count: NonNullable<unknown> }} Policy_Cond_Lines_SpecInputs */
/** @typedef {{ model: NonNullable<unknown> }} Policy_Cond_Model_HintInputs */
/** @typedef {{}} Policy_Cond_Paths_OnlyInputs */
/** @typedef {{}} Policy_Cond_Risk_L0Inputs */
/** @typedef {{}} Policy_Cond_Risk_L1Inputs */
/** @typedef {{}} Policy_Cond_Risk_L2Inputs */
/** @typedef {{ risk: NonNullable<unknown> }} Policy_Cond_Risk_OtherInputs */
/** @typedef {{}} Policy_Err_Max_Lt_ArbInputs */
/** @typedef {{}} Policy_Err_Oracle_ModelInputs */
/** @typedef {{}} Policy_Err_Positive_IntInputs */
/** @typedef {{}} Policy_Err_Reviewer_ModelInputs */
/** @typedef {{}} Policy_Family_AnyInputs */
/** @typedef {{}} Policy_Family_PreferInputs */
/** @typedef {{}} Policy_Family_RequireInputs */
/** @typedef {{}} Policy_Kind_AliasInputs */
/** @typedef {{}} Policy_Kind_GroupInputs */
/** @typedef {{ window: NonNullable<unknown>, pct: NonNullable<unknown> }} Quota_Degraded_HintInputs */
/** @typedef {{}} Quota_Exhausted_HintInputs */
/** @typedef {{ pct: NonNullable<unknown>, tag: NonNullable<unknown> }} Quota_Line_5hInputs */
/** @typedef {{ pct: NonNullable<unknown>, tag: NonNullable<unknown> }} Quota_Line_MonthlyInputs */
/** @typedef {{ pct: NonNullable<unknown>, tag: NonNullable<unknown> }} Quota_Line_WeeklyInputs */
/** @typedef {{}} Quota_No_DataInputs */
/** @typedef {{ prefix: NonNullable<unknown>, pct: NonNullable<unknown> }} Quota_Opt_BelowInputs */
/** @typedef {{ prefix: NonNullable<unknown> }} Quota_Opt_UnlimitedInputs */
/** @typedef {{}} Quota_Prefix_5hInputs */
/** @typedef {{}} Quota_Prefix_WeeklyInputs */
/** @typedef {{}} Quota_Refresh_LabelInputs */
/** @typedef {{}} Quota_Refresh_TipInputs */
/** @typedef {{}} Quota_Section_DescInputs */
/** @typedef {{}} Quota_Section_TitleInputs */
/** @typedef {{ agent: NonNullable<unknown> }} Quota_Select_5h_AriaInputs */
/** @typedef {{ agent: NonNullable<unknown> }} Quota_Select_Weekly_AriaInputs */
/** @typedef {{}} Quota_Short_5hInputs */
/** @typedef {{}} Quota_Short_WeeklyInputs */
/** @typedef {{ agent: NonNullable<unknown> }} Quota_Skeleton_LabelInputs */
/** @typedef {{}} Quota_Stale_TokenInputs */
/** @typedef {{ count: NonNullable<unknown> }} Quota_Summary_ManyInputs */
/** @typedef {{}} Quota_Summary_UnlimitedInputs */
/** @typedef {{ pct: NonNullable<unknown> }} Quota_Summary_Weekly_ShortInputs */
/** @typedef {{}} Quota_Tag_BelowInputs */
/** @typedef {{}} Quota_Tag_ExhaustedInputs */
/** @typedef {{}} Quota_UnavailableInputs */
/** @typedef {{}} Rubrics_Baseline_AlwaysInputs */
/** @typedef {{}} Rubrics_Baseline_TitleInputs */
/** @typedef {{}} Rubrics_Builtin_Decide_Premortem_DescInputs */
/** @typedef {{}} Rubrics_Builtin_Decide_Premortem_TitleInputs */
/** @typedef {{}} Rubrics_Builtin_Lean_Diff_DescInputs */
/** @typedef {{}} Rubrics_Builtin_Lean_Diff_TitleInputs */
/** @typedef {{}} Rubrics_Builtin_New_Comments_DescInputs */
/** @typedef {{}} Rubrics_Builtin_New_Comments_TitleInputs */
/** @typedef {{}} Rubrics_Builtin_Plan_Sharpen_DescInputs */
/** @typedef {{}} Rubrics_Builtin_Plan_Sharpen_TitleInputs */
/** @typedef {{ id: NonNullable<unknown> }} Rubrics_Created_NoticeInputs */
/** @typedef {{}} Rubrics_Empty_CustomInputs */
/** @typedef {{}} Rubrics_Enforcement_AdvisoryInputs */
/** @typedef {{}} Rubrics_Enforcement_BlockingInputs */
/** @typedef {{}} Rubrics_Enforcement_LabelInputs */
/** @typedef {{}} Rubrics_Enforcement_OffInputs */
/** @typedef {{}} Rubrics_Group_CustomInputs */
/** @typedef {{}} Rubrics_Group_OracleInputs */
/** @typedef {{}} Rubrics_Group_ReviewerInputs */
/** @typedef {{ paths: NonNullable<unknown> }} Rubrics_Meta_PathsInputs */
/** @typedef {{}} Rubrics_Meta_Paths_NondiffInputs */
/** @typedef {{ roles: NonNullable<unknown>, tokens: NonNullable<unknown> }} Rubrics_Meta_Roles_TokensInputs */
/** @typedef {{ path: NonNullable<unknown> }} Rubrics_Meta_SourceInputs */
/** @typedef {{}} Rubrics_New_CreateInputs */
/** @typedef {{}} Rubrics_New_PlaceholderInputs */
/** @typedef {{}} Rubrics_New_TemplateInputs */
/** @typedef {{}} Rubrics_Open_FileInputs */
/** @typedef {{ tokens: NonNullable<unknown>, max: NonNullable<unknown> }} Rubrics_Over_BudgetInputs */
/** @typedef {{}} Rubrics_Override_IndicatorInputs */
/** @typedef {{}} Rubrics_Precheck_TagInputs */
/** @typedef {{}} Rubrics_Remote_Create_UnsupportedInputs */
/** @typedef {{}} Rubrics_Remote_Local_OnlyInputs */
/** @typedef {{}} Rubrics_Source_BuiltinInputs */
/** @typedef {{}} Rubrics_Source_GlobalInputs */
/** @typedef {{}} Rubrics_Source_RepoInputs */
/** @typedef {{}} Rubrics_Stage_ArbitrateInputs */
/** @typedef {{}} Rubrics_Stage_DecideInputs */
/** @typedef {{}} Rubrics_Stage_PlanInputs */
/** @typedef {{}} Rubrics_Stage_ReviewInputs */
/** @typedef {{ active: NonNullable<unknown>, tokens: NonNullable<unknown>, max: NonNullable<unknown> }} Rubrics_SummaryInputs */
/** @typedef {{ max: NonNullable<unknown> }} Rubrics_Summary_EmptyInputs */
/** @typedef {{}} Rubrics_TitleInputs */
/** @typedef {{}} Scope_HostInputs */
/** @typedef {{}} Scope_ProjectInputs */
/** @typedef {{}} Scope_WorktreeInputs */
/** @typedef {{}} Settings_Add_CandidateInputs */
/** @typedef {{}} Settings_Back_TimelineInputs */
/** @typedef {{}} Settings_Badge_Desc_EmojiInputs */
/** @typedef {{}} Settings_Badge_Desc_MinimalInputs */
/** @typedef {{}} Settings_Badge_Desc_TextInputs */
/** @typedef {{}} Settings_Badge_Info_LabelInputs */
/** @typedef {{}} Settings_Badge_TitleInputs */
/** @typedef {{}} Settings_Cand_Cached_CatalogInputs */
/** @typedef {{}} Settings_Cand_Current_CfgInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_Delete_AriaInputs */
/** @typedef {{}} Settings_Cand_Delete_TipInputs */
/** @typedef {{}} Settings_Cand_EffortInputs */
/** @typedef {{ role: NonNullable<unknown> }} Settings_Cand_Family_AriaInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_List_AriaInputs */
/** @typedef {{}} Settings_Cand_Loading_ModelsInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_Model_Id_AriaInputs */
/** @typedef {{}} Settings_Cand_Model_PlaceholderInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_Move_Down_AriaInputs */
/** @typedef {{}} Settings_Cand_Move_Down_TipInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_Move_Up_AriaInputs */
/** @typedef {{}} Settings_Cand_Move_Up_TipInputs */
/** @typedef {{}} Settings_Cand_No_MatchInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_Options_AriaInputs */
/** @typedef {{}} Settings_Cand_Pick_ModelInputs */
/** @typedef {{}} Settings_Cand_Picker_Close_AriaInputs */
/** @typedef {{}} Settings_Cand_PrimaryInputs */
/** @typedef {{}} Settings_Cand_Refresh_Models_AriaInputs */
/** @typedef {{}} Settings_Cand_Refresh_Models_TipInputs */
/** @typedef {{ role: NonNullable<unknown>, index: NonNullable<unknown> }} Settings_Cand_Search_AriaInputs */
/** @typedef {{}} Settings_Cand_Search_PlaceholderInputs */
/** @typedef {{}} Settings_Cand_SubtitleInputs */
/** @typedef {{}} Settings_Cand_Unavail_CatalogInputs */
/** @typedef {{}} Settings_Cand_Unavail_HostInputs */
/** @typedef {{}} Settings_Cand_Unavail_RenewalInputs */
/** @typedef {{}} Settings_Cand_Unavail_Signed_OutInputs */
/** @typedef {{}} Settings_Clear_OverridesInputs */
/** @typedef {{}} Settings_Discard_BtnInputs */
/** @typedef {{}} Settings_Discard_PromptInputs */
/** @typedef {{ name: NonNullable<unknown> }} Settings_Editing_RepoInputs */
/** @typedef {{}} Settings_Global_DefaultInputs */
/** @typedef {{}} Settings_Inherit_AllInputs */
/** @typedef {{}} Settings_Inherit_DefaultInputs */
/** @typedef {{}} Settings_Inherit_GlobalInputs */
/** @typedef {{}} Settings_Loading_PolicyInputs */
/** @typedef {{}} Settings_Loading_TitleInputs */
/** @typedef {{}} Settings_Loop_Arb_LabelInputs */
/** @typedef {{ arb: NonNullable<unknown>, max: NonNullable<unknown>, rotRounds: NonNullable<unknown>, rotTokens: NonNullable<unknown> }} Settings_Loop_DescInputs */
/** @typedef {{}} Settings_Loop_Max_LabelInputs */
/** @typedef {{}} Settings_Loop_Rot_Rounds_LabelInputs */
/** @typedef {{}} Settings_Loop_Rot_Tokens_LabelInputs */
/** @typedef {{ arb: NonNullable<unknown>, max: NonNullable<unknown> }} Settings_Loop_SummaryInputs */
/** @typedef {{}} Settings_Loop_TitleInputs */
/** @typedef {{}} Settings_No_Models_WarnInputs */
/** @typedef {{}} Settings_Oracle_DescInputs */
/** @typedef {{ count: NonNullable<unknown> }} Settings_Override_CountInputs */
/** @typedef {{}} Settings_Override_RepoInputs */
/** @typedef {{}} Settings_Picker_Cached_HintInputs */
/** @typedef {{ agent: NonNullable<unknown> }} Settings_Picker_Signed_OutInputs */
/** @typedef {{ agent: NonNullable<unknown>, cmd: NonNullable<unknown> }} Settings_Picker_Stale_TokenInputs */
/** @typedef {{}} Settings_Picker_Unavail_HintInputs */
/** @typedef {{}} Settings_Promoted_OkInputs */
/** @typedef {{}} Settings_Repo_LabelInputs */
/** @typedef {{ name: NonNullable<unknown> }} Settings_Repo_NamedInputs */
/** @typedef {{}} Settings_Repo_Override_BadgeInputs */
/** @typedef {{ name: NonNullable<unknown> }} Settings_Repo_Override_OptInputs */
/** @typedef {{}} Settings_Repo_Override_Reset_Dirty_TipInputs */
/** @typedef {{}} Settings_Repo_Override_Reset_TipInputs */
/** @typedef {{}} Settings_Reviewer_DescInputs */
/** @typedef {{}} Settings_Scope_LabelInputs */
/** @typedef {{ name: NonNullable<unknown> }} Settings_Switch_RepoInputs */
/** @typedef {{}} Settings_Tab_PolicyInputs */
/** @typedef {{}} Settings_Tab_Policy_DirtyInputs */
/** @typedef {{}} Settings_Tab_SystemInputs */
/** @typedef {{}} Settings_TitleInputs */
/** @typedef {{}} Settings_Title_DirtyInputs */
/** @typedef {{}} Settings_Unset_OkInputs */
/** @typedef {{}} Status_ApproveInputs */
/** @typedef {{}} Status_BlockInputs */
/** @typedef {{}} Status_DecidedInputs */
/** @typedef {{ option: NonNullable<unknown> }} Status_Decided_OptInputs */
/** @typedef {{}} Status_ErrorInputs */
/** @typedef {{}} Status_HumanInputs */
/** @typedef {{}} Status_IdleInputs */
/** @typedef {{}} Status_PassInputs */
/** @typedef {{}} Status_ReviseInputs */
/** @typedef {{}} Status_RuledInputs */
/** @typedef {{}} Status_RunningInputs */
/** @typedef {{}} Status_SkippedInputs */
/** @typedef {{}} Status_TamperedInputs */
/** @typedef {{}} Statusbar_DelegatedInputs */
/** @typedef {{}} Statusbar_DisconnectedInputs */
/** @typedef {{ count: NonNullable<unknown> }} Statusbar_Human_ManyInputs */
/** @typedef {{}} Statusbar_Human_OneInputs */
/** @typedef {{}} Statusbar_OfflineInputs */
/** @typedef {{}} Statusbar_PausedInputs */
/** @typedef {{}} Statusbar_Resting_PillInputs */
/** @typedef {{}} Statusbar_Resting_SuffixInputs */
/** @typedef {{ count: NonNullable<unknown>, resting: NonNullable<unknown> }} Statusbar_Running_ManyInputs */
/** @typedef {{ count: NonNullable<unknown> }} Statusbar_Running_MoreInputs */
/** @typedef {{ stage: NonNullable<unknown>, resting: NonNullable<unknown> }} Statusbar_Running_OneInputs */
/** @typedef {{ stage: NonNullable<unknown>, extra: NonNullable<unknown>, resting: NonNullable<unknown> }} Statusbar_Running_Primary_PlusInputs */
/** @typedef {{}} Statusbar_Stage_ArbitrateInputs */
/** @typedef {{}} Statusbar_Stage_DecideInputs */
/** @typedef {{}} Statusbar_Stage_PlanInputs */
/** @typedef {{ round: NonNullable<unknown> }} Statusbar_Stage_Plan_RoundInputs */
/** @typedef {{ round: NonNullable<unknown> }} Statusbar_Stage_ReviewInputs */
/** @typedef {{}} Statusbar_Stage_RunningInputs */
/** @typedef {{ host: NonNullable<unknown> }} Statusbar_Tip_ActiveInputs */
/** @typedef {{ host: NonNullable<unknown> }} Statusbar_Tip_Cli_MissingInputs */
/** @typedef {{}} Statusbar_Tip_DefaultInputs */
/** @typedef {{ host: NonNullable<unknown>, rem: NonNullable<unknown> }} Statusbar_Tip_DelegatedInputs */
/** @typedef {{ rem: NonNullable<unknown> }} Statusbar_Tip_Delegated_RemInputs */
/** @typedef {{ host: NonNullable<unknown>, resting: NonNullable<unknown>, count: NonNullable<unknown> }} Statusbar_Tip_HumanInputs */
/** @typedef {{ host: NonNullable<unknown> }} Statusbar_Tip_OfflineInputs */
/** @typedef {{ host: NonNullable<unknown> }} Statusbar_Tip_PausedInputs */
/** @typedef {{}} Statusbar_Tip_Running_FooterInputs */
/** @typedef {{ host: NonNullable<unknown>, resting: NonNullable<unknown>, count: NonNullable<unknown> }} Statusbar_Tip_Running_HeadInputs */
/** @typedef {{ host: NonNullable<unknown>, resting: NonNullable<unknown>, count: NonNullable<unknown> }} Statusbar_Tip_Running_InlineInputs */
/** @typedef {{}} Step_ArbitrateInputs */
/** @typedef {{}} Step_DecideInputs */
/** @typedef {{}} Step_PlanInputs */
/** @typedef {{ round: NonNullable<unknown> }} Step_ReviewInputs */
/** @typedef {{}} Step_Running_ArbitrateInputs */
/** @typedef {{}} Step_Running_DecideInputs */
/** @typedef {{}} Step_Running_PlanInputs */
/** @typedef {{}} Step_Running_ReviewInputs */
/** @typedef {{}} System_Channel_In_ProcessInputs */
/** @typedef {{}} System_Channel_Orca_SubInputs */
/** @typedef {{ kind: NonNullable<unknown>, spawns: NonNullable<unknown> }} System_Channel_SpawnsInputs */
/** @typedef {{}} System_Check_UpdateInputs */
/** @typedef {{}} System_Checking_UpdateInputs */
/** @typedef {{}} System_Cli_Newer_BadgeInputs */
/** @typedef {{ cli: NonNullable<unknown>, plugin: NonNullable<unknown> }} System_Cli_Newer_TextInputs */
/** @typedef {{}} System_Cli_Not_InstalledInputs */
/** @typedef {{}} System_Cli_Outdated_BadgeInputs */
/** @typedef {{}} System_Cli_Path_CopiedInputs */
/** @typedef {{}} System_Cli_Path_Copy_AriaInputs */
/** @typedef {{}} System_Cli_Up_To_Date_BadgeInputs */
/** @typedef {{}} System_Conn_ChannelInputs */
/** @typedef {{}} System_Conn_HostInputs */
/** @typedef {{}} System_Conn_Last_ContactInputs */
/** @typedef {{}} System_Conn_Last_Contact_SkeletonInputs */
/** @typedef {{}} System_Conn_LatencyInputs */
/** @typedef {{}} System_Conn_Latency_LocalInputs */
/** @typedef {{}} System_Conn_Latency_ReadingInputs */
/** @typedef {{ last: NonNullable<unknown>, med: NonNullable<unknown> }} System_Conn_Latency_StatsInputs */
/** @typedef {{}} System_Conn_OfflineInputs */
/** @typedef {{}} System_Conn_OkInputs */
/** @typedef {{}} System_Conn_PingInputs */
/** @typedef {{}} System_Conn_Ping_FailedInputs */
/** @typedef {{ detail: NonNullable<unknown> }} System_Conn_Ping_Failed_DetailInputs */
/** @typedef {{}} System_Conn_PingingInputs */
/** @typedef {{ clock: NonNullable<unknown> }} System_Conn_Stale_LastInputs */
/** @typedef {{}} System_Conn_Stale_NeverInputs */
/** @typedef {{}} System_Conn_TitleInputs */
/** @typedef {{}} System_Diag_Clear_AriaInputs */
/** @typedef {{}} System_Diag_Clear_TipInputs */
/** @typedef {{}} System_Diag_CopiedInputs */
/** @typedef {{ count: NonNullable<unknown>, warns: NonNullable<unknown> }} System_Diag_DescInputs */
/** @typedef {{}} System_Diag_Desc_EmptyInputs */
/** @typedef {{ count: NonNullable<unknown> }} System_Diag_Desc_WarnsInputs */
/** @typedef {{}} System_Diag_Export_FailedInputs */
/** @typedef {{ detail: NonNullable<unknown> }} System_Diag_Export_Failed_DetailInputs */
/** @typedef {{ path: NonNullable<unknown> }} System_Diag_ExportedInputs */
/** @typedef {{ name: NonNullable<unknown> }} System_Diag_Exported_NameInputs */
/** @typedef {{}} System_Diag_Refresh_AriaInputs */
/** @typedef {{}} System_Diag_TitleInputs */
/** @typedef {{ count: NonNullable<unknown> }} System_Env_Desc_CountsInputs */
/** @typedef {{}} System_Env_Desc_DefaultInputs */
/** @typedef {{}} System_Env_Global_CopiedInputs */
/** @typedef {{}} System_Env_Global_Copy_AriaInputs */
/** @typedef {{}} System_Env_Global_EmptyInputs */
/** @typedef {{}} System_Env_Global_LabelInputs */
/** @typedef {{}} System_Env_Last_FetchInputs */
/** @typedef {{ count: NonNullable<unknown> }} System_Env_Model_CountInputs */
/** @typedef {{}} System_Env_Model_LabelInputs */
/** @typedef {{}} System_Env_Repo_CopiedInputs */
/** @typedef {{}} System_Env_Repo_Copy_AriaInputs */
/** @typedef {{}} System_Env_Repo_EmptyInputs */
/** @typedef {{}} System_Env_Repo_LabelInputs */
/** @typedef {{}} System_Env_TitleInputs */
/** @typedef {{ count: NonNullable<unknown> }} System_Env_Warnings_CountInputs */
/** @typedef {{}} System_Env_Warnings_LabelInputs */
/** @typedef {{}} System_Follow_WorkspaceInputs */
/** @typedef {{}} System_Footer_Cli_MissingInputs */
/** @typedef {{ version: NonNullable<unknown> }} System_Footer_Install_TipInputs */
/** @typedef {{ plugin: NonNullable<unknown>, cli: NonNullable<unknown> }} System_Footer_Plugin_CliInputs */
/** @typedef {{ version: NonNullable<unknown> }} System_Footer_Upgrade_TipInputs */
/** @typedef {{}} System_Install_CliInputs */
/** @typedef {{}} System_Path_LabelInputs */
/** @typedef {{}} System_Plugin_LabelInputs */
/** @typedef {{}} System_Reinstall_CliInputs */
/** @typedef {{}} System_ReinstallingInputs */
/** @typedef {{}} System_Upgrade_Cmd_CopiedInputs */
/** @typedef {{}} System_Upgrade_Cmd_Copy_AriaInputs */
/** @typedef {{ version: NonNullable<unknown> }} System_Upgrade_ToInputs */
/** @typedef {{}} System_Version_TitleInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Advisories_CountInputs */
/** @typedef {{}} Timeline_All_PassInputs */
/** @typedef {{ step: NonNullable<unknown>, state: NonNullable<unknown>, open: NonNullable<unknown> }} Timeline_Brief_OpenInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Brief_Pass_FixedInputs */
/** @typedef {{ step: NonNullable<unknown> }} Timeline_Brief_RunningInputs */
/** @typedef {{ step: NonNullable<unknown>, state: NonNullable<unknown> }} Timeline_Brief_StateInputs */
/** @typedef {{}} Timeline_Btn_OpenInputs */
/** @typedef {{}} Timeline_Btn_OpeningInputs */
/** @typedef {{}} Timeline_Btn_ResumeInputs */
/** @typedef {{}} Timeline_Btn_ResumingInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Count_BlockedInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Count_HumanInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Count_PassedInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Count_RunningInputs */
/** @typedef {{}} Timeline_Diff_BranchInputs */
/** @typedef {{}} Timeline_Diff_CleanInputs */
/** @typedef {{ scope: NonNullable<unknown>, files: NonNullable<unknown> }} Timeline_Diff_FilesInputs */
/** @typedef {{}} Timeline_Diff_LabelInputs */
/** @typedef {{}} Timeline_Diff_WorkingInputs */
/** @typedef {{ text: NonNullable<unknown> }} Timeline_Dispute_PrefixInputs */
/** @typedef {{}} Timeline_Empty_Hint_PlanInputs */
/** @typedef {{}} Timeline_Empty_Preview_HumanInputs */
/** @typedef {{}} Timeline_Empty_Preview_LabelInputs */
/** @typedef {{}} Timeline_Empty_Preview_ReviewInputs */
/** @typedef {{}} Timeline_Empty_Preview_SkipInputs */
/** @typedef {{}} Timeline_Empty_TitleInputs */
/** @typedef {{}} Timeline_Finding_AdvisoryInputs */
/** @typedef {{}} Timeline_Finding_OverruledInputs */
/** @typedef {{ round: NonNullable<unknown> }} Timeline_Finding_Resolved_RoundInputs */
/** @typedef {{}} Timeline_Finding_UpheldInputs */
/** @typedef {{}} Timeline_Fixed_BadgeInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Fixed_HeadingInputs */
/** @typedef {{}} Timeline_Host_EmptyInputs */
/** @typedef {{ projects: NonNullable<unknown>, worktrees: NonNullable<unknown> }} Timeline_Host_SubtitleInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Inline_AdvisoriesInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Inline_All_FixedInputs */
/** @typedef {{ open: NonNullable<unknown> }} Timeline_Inline_OpenInputs */
/** @typedef {{ open: NonNullable<unknown>, resolved: NonNullable<unknown> }} Timeline_Inline_Open_FixedInputs */
/** @typedef {{ name: NonNullable<unknown> }} Timeline_List_Project_AriaInputs */
/** @typedef {{ label: NonNullable<unknown> }} Timeline_List_Step_AriaInputs */
/** @typedef {{ name: NonNullable<unknown> }} Timeline_List_Worktree_AriaInputs */
/** @typedef {{ loc: NonNullable<unknown>, line: NonNullable<unknown> }} Timeline_Open_File_Line_TipInputs */
/** @typedef {{ loc: NonNullable<unknown> }} Timeline_Open_File_TipInputs */
/** @typedef {{ short: NonNullable<unknown> }} Timeline_Pill_BlockInputs */
/** @typedef {{ short: NonNullable<unknown>, count: NonNullable<unknown> }} Timeline_Pill_Block_CountInputs */
/** @typedef {{}} Timeline_Project_EmptyInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Project_SubtitleInputs */
/** @typedef {{ index: NonNullable<unknown> }} Timeline_Rule_IndexInputs */
/** @typedef {{ text: NonNullable<unknown> }} Timeline_Ruling_PrefixInputs */
/** @typedef {{}} Timeline_Sev_BlockerInputs */
/** @typedef {{}} Timeline_Sev_MajorInputs */
/** @typedef {{}} Timeline_Sev_MinorInputs */
/** @typedef {{}} Timeline_Skeleton_StepsInputs */
/** @typedef {{}} Timeline_Skeleton_TitleInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Snippet_FixedInputs */
/** @typedef {{ resolved: NonNullable<unknown>, raised: NonNullable<unknown> }} Timeline_Snippet_Fixed_FoundInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Snippet_FoundInputs */
/** @typedef {{}} Timeline_Stale_NeverInputs */
/** @typedef {{ clock: NonNullable<unknown> }} Timeline_Stale_PriorInputs */
/** @typedef {{}} Timeline_Totals_IssuesInputs */
/** @typedef {{}} Timeline_Totals_Issues_CleanInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Totals_Issues_FixedInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Totals_Issues_LeftInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Totals_Issues_Left_SepInputs */
/** @typedef {{ count: NonNullable<unknown> }} Timeline_Totals_Issues_TipsInputs */
/** @typedef {{}} Timeline_Totals_TimeInputs */
/** @typedef {{}} Timeline_Totals_TokensInputs */
/** @typedef {{ text: NonNullable<unknown> }} Timeline_Trigger_PrefixInputs */
/** @typedef {{}} Timeline_UngroupedInputs */
/** @typedef {{ error: NonNullable<unknown> }} Worker_Cli_Check_FailedInputs */
/** @typedef {{ plugin: NonNullable<unknown> }} Worker_Cli_Check_MissingInputs */
/** @typedef {{ latest: NonNullable<unknown>, plugin: NonNullable<unknown> }} Worker_Cli_Check_NewerInputs */
/** @typedef {{ plugin: NonNullable<unknown>, current: NonNullable<unknown> }} Worker_Cli_Check_SyncInputs */
/** @typedef {{ version: NonNullable<unknown> }} Worker_Cli_Check_Up_To_DateInputs */
/** @typedef {{}} Worker_Cli_Install_FailedInputs */
/** @typedef {{ path: NonNullable<unknown> }} Worker_Cli_PreservedInputs */
/** @typedef {{ path: NonNullable<unknown> }} Worker_Cli_ReadyInputs */
/** @typedef {{ key: NonNullable<unknown> }} Worker_Codex_Trust_DisabledInputs */
/** @typedef {{ path: NonNullable<unknown> }} Worker_Codex_Trust_GrantedInputs */
/** @typedef {{ key: NonNullable<unknown> }} Worker_Codex_Trust_Persisted_OnlyInputs */
/** @typedef {{}} Worker_Codex_Trust_Recheck_FailedInputs */
/** @typedef {{ reason: NonNullable<unknown> }} Worker_Codex_Trust_SkippedInputs */
/** @typedef {{}} Worker_Codex_Trust_UnchangedInputs */
/** @typedef {{ reason: NonNullable<unknown> }} Worker_Codex_Trust_UnconfirmedInputs */
/** @typedef {{}} Worker_Codex_Trust_Unknown_ReasonInputs */
/** @typedef {{ key: NonNullable<unknown> }} Worker_Codex_Trust_UnresolvedInputs */
/** @typedef {{}} Worker_Config_EmptyInputs */
/** @typedef {{}} Worker_Config_Missing_RepoInputs */
/** @typedef {{}} Worker_Config_Missing_Repo_SaveInputs */
/** @typedef {{}} Worker_Config_Promote_EmptyInputs */
/** @typedef {{}} Worker_Config_Promote_FailedInputs */
/** @typedef {{}} Worker_Config_Save_FailedInputs */
/** @typedef {{}} Worker_Config_Saved_GlobalInputs */
/** @typedef {{}} Worker_Config_Saved_LocalInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Config_Saved_RemoteInputs */
/** @typedef {{}} Worker_Config_Unset_EmptyInputs */
/** @typedef {{}} Worker_Config_Unset_FailedInputs */
/** @typedef {{ caseId: NonNullable<unknown> }} Worker_Decision_AcceptedInputs */
/** @typedef {{ caseId: NonNullable<unknown>, optionId: NonNullable<unknown> }} Worker_Decision_Accepted_OptInputs */
/** @typedef {{ caseId: NonNullable<unknown> }} Worker_Decision_Already_AcceptedInputs */
/** @typedef {{ caseId: NonNullable<unknown> }} Worker_Decision_Already_Rolled_BackInputs */
/** @typedef {{}} Worker_Decision_Manual_FallbackInputs */
/** @typedef {{ cmd: NonNullable<unknown> }} Worker_Decision_Manual_NextInputs */
/** @typedef {{ reason: NonNullable<unknown>, summary: NonNullable<unknown>, next: NonNullable<unknown> }} Worker_Decision_Manual_RollbackInputs */
/** @typedef {{ summary: NonNullable<unknown>, command: NonNullable<unknown> }} Worker_Decision_Manual_Summary_CmdInputs */
/** @typedef {{}} Worker_Decision_Missing_IdInputs */
/** @typedef {{ recorded: NonNullable<unknown>, baseline: NonNullable<unknown> }} Worker_Decision_Reason_Base_Sha_MismatchInputs */
/** @typedef {{ current: NonNullable<unknown>, expected: NonNullable<unknown> }} Worker_Decision_Reason_Branch_MismatchInputs */
/** @typedef {{ count: NonNullable<unknown>, baseSha7: NonNullable<unknown>, caseId: NonNullable<unknown> }} Worker_Decision_Reason_Missing_TrailerInputs */
/** @typedef {{}} Worker_Decision_Reason_No_Direct_ShellInputs */
/** @typedef {{ current: NonNullable<unknown>, expected: NonNullable<unknown> }} Worker_Decision_Reason_Repo_MismatchInputs */
/** @typedef {{ commits: NonNullable<unknown>, detail: NonNullable<unknown> }} Worker_Decision_Reason_Revert_ConflictInputs */
/** @typedef {{ worktree: NonNullable<unknown> }} Worker_Decision_Reason_Worktree_UnverifiedInputs */
/** @typedef {{ caseId: NonNullable<unknown> }} Worker_Decision_Rolled_BackInputs */
/** @typedef {{ caseId: NonNullable<unknown>, commits: NonNullable<unknown> }} Worker_Decision_Rolled_Back_CommitsInputs */
/** @typedef {{}} Worker_Decision_UpdatedInputs */
/** @typedef {{ agent: NonNullable<unknown> }} Worker_Guidance_Install_AgentInputs */
/** @typedef {{}} Worker_Guidance_Install_AllInputs */
/** @typedef {{}} Worker_Guidance_Invalid_ActionInputs */
/** @typedef {{}} Worker_Guidance_Read_FailedInputs */
/** @typedef {{}} Worker_Guidance_Remote_FailedInputs */
/** @typedef {{ agent: NonNullable<unknown> }} Worker_Guidance_Uninstall_AgentInputs */
/** @typedef {{}} Worker_Guidance_Uninstall_AllInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Host_UnreachableInputs */
/** @typedef {{}} Worker_Lease_No_SlugInputs */
/** @typedef {{ label: NonNullable<unknown>, slug: NonNullable<unknown> }} Worker_Lease_Remote_AmbiguousInputs */
/** @typedef {{}} Worker_Lease_Remote_FailedInputs */
/** @typedef {{ label: NonNullable<unknown>, slug: NonNullable<unknown> }} Worker_Lease_Remote_Missing_RepoInputs */
/** @typedef {{ label: NonNullable<unknown>, version: NonNullable<unknown> }} Worker_Lease_Remote_UnsupportedInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Worker_Open_File_FailedInputs */
/** @typedef {{}} Worker_Open_File_Invalid_PathInputs */
/** @typedef {{}} Worker_Open_File_No_WsInputs */
/** @typedef {{}} Worker_Open_File_UnsupportedInputs */
/** @typedef {{}} Worker_Pause_OffInputs */
/** @typedef {{}} Worker_Pause_OnInputs */
/** @typedef {{}} Worker_Quotas_Read_FailedInputs */
/** @typedef {{ envName: NonNullable<unknown>, detail: NonNullable<unknown> }} Worker_Remote_Cli_Install_FailedInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Cli_Install_TimeoutInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Cli_Installer_TimeoutInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Cli_No_HandleInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Cli_No_WorkspaceInputs */
/** @typedef {{ envName: NonNullable<unknown>, detail: NonNullable<unknown> }} Worker_Remote_Cli_Open_Term_FailedInputs */
/** @typedef {{ envName: NonNullable<unknown>, version: NonNullable<unknown> }} Worker_Remote_Cli_SyncedInputs */
/** @typedef {{ envName: NonNullable<unknown>, version: NonNullable<unknown> }} Worker_Remote_Cli_Synced_PreservedInputs */
/** @typedef {{ envName: NonNullable<unknown>, chunk: NonNullable<unknown>, total: NonNullable<unknown>, detail: NonNullable<unknown> }} Worker_Remote_Cli_Transfer_FailedInputs */
/** @typedef {{ envName: NonNullable<unknown>, chunk: NonNullable<unknown>, total: NonNullable<unknown> }} Worker_Remote_Cli_Transfer_TimeoutInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Guidance_OutdatedInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Jump_FallbackInputs */
/** @typedef {{ envName: NonNullable<unknown>, detail: NonNullable<unknown> }} Worker_Remote_Jump_Fallback_ErrInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Jump_FocusedInputs */
/** @typedef {{ envName: NonNullable<unknown>, detail: NonNullable<unknown> }} Worker_Remote_Jump_Focused_Resume_ErrInputs */
/** @typedef {{ envName: NonNullable<unknown> }} Worker_Remote_Jump_Running_FocusedInputs */
/** @typedef {{}} Worker_Script_MissingInputs */
/** @typedef {{}} Worker_Session_MissingInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Worker_Session_Open_ErrInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Worker_Session_Remote_ErrInputs */
/** @typedef {{}} Worker_Session_Remote_FocusedInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Worker_Session_Remote_Focused_Resume_ErrInputs */
/** @typedef {{}} Worker_Session_Remote_MissingInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Worker_Session_Resume_ErrInputs */
/** @typedef {{}} Worker_Session_Running_FocusedInputs */
/** @typedef {{}} Worker_Session_Running_UnreachableInputs */
/** @typedef {{ detail: NonNullable<unknown> }} Worker_Session_Ws_ErrInputs */
/** @typedef {{}} Worker_Target_ConflictInputs */
import * as __en from "./en.js"
import * as __zh_cn2 from "./zh-CN.js"
/**
* | output |
* | --- |
* | "Cancel" |
*
* @param {Common_CancelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_cancel = /** @type {((inputs?: Common_CancelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_CancelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_cancel(inputs)
	return __en.common_cancel(inputs)
});
/**
* | output |
* | --- |
* | "Close" |
*
* @param {Common_CloseInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_close = /** @type {((inputs?: Common_CloseInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_CloseInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_close(inputs)
	return __en.common_close(inputs)
});
/**
* | output |
* | --- |
* | "Collapse" |
*
* @param {Common_CollapseInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_collapse = /** @type {((inputs?: Common_CollapseInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_CollapseInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_collapse(inputs)
	return __en.common_collapse(inputs)
});
/**
* | output |
* | --- |
* | "Copy" |
*
* @param {Common_CopyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_copy = /** @type {((inputs?: Common_CopyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_CopyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_copy(inputs)
	return __en.common_copy(inputs)
});
/**
* | output |
* | --- |
* | "Current" |
*
* @param {Common_CurrentInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_current = /** @type {((inputs?: Common_CurrentInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_CurrentInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_current(inputs)
	return __en.common_current(inputs)
});
/**
* | output |
* | --- |
* | "Default" |
*
* @param {Common_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_default = /** @type {((inputs?: Common_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_default(inputs)
	return __en.common_default(inputs)
});
/**
* | output |
* | --- |
* | "Export" |
*
* @param {Common_ExportInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_export = /** @type {((inputs?: Common_ExportInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_ExportInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_export(inputs)
	return __en.common_export(inputs)
});
/**
* | output |
* | --- |
* | "Install" |
*
* @param {Common_InstallInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_install = /** @type {((inputs?: Common_InstallInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_InstallInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_install(inputs)
	return __en.common_install(inputs)
});
/**
* | output |
* | --- |
* | "Installing…" |
*
* @param {Common_InstallingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_installing = /** @type {((inputs?: Common_InstallingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_InstallingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_installing(inputs)
	return __en.common_installing(inputs)
});
/**
* | output |
* | --- |
* | "Local" |
*
* @param {Common_LocalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_local = /** @type {((inputs?: Common_LocalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_LocalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_local(inputs)
	return __en.common_local(inputs)
});
/**
* | output |
* | --- |
* | "Local CLI" |
*
* @param {Common_Local_CliInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_local_cli = /** @type {((inputs?: Common_Local_CliInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_Local_CliInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_local_cli(inputs)
	return __en.common_local_cli(inputs)
});
/**
* | output |
* | --- |
* | "None" |
*
* @param {Common_NoneInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_none = /** @type {((inputs?: Common_NoneInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_NoneInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_none(inputs)
	return __en.common_none(inputs)
});
/**
* | output |
* | --- |
* | "Off" |
*
* @param {Common_OffInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_off = /** @type {((inputs?: Common_OffInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_OffInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_off(inputs)
	return __en.common_off(inputs)
});
/**
* | output |
* | --- |
* | "Offline" |
*
* @param {Common_OfflineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_offline = /** @type {((inputs?: Common_OfflineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_OfflineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_offline(inputs)
	return __en.common_offline(inputs)
});
/**
* | output |
* | --- |
* | "On" |
*
* @param {Common_OnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_on = /** @type {((inputs?: Common_OnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_OnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_on(inputs)
	return __en.common_on(inputs)
});
/**
* | output |
* | --- |
* | "Operation failed" |
*
* @param {Common_Operation_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_operation_failed = /** @type {((inputs?: Common_Operation_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_Operation_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_operation_failed(inputs)
	return __en.common_operation_failed(inputs)
});
/**
* | output |
* | --- |
* | "Paired env {envName}" |
*
* @param {Common_Paired_EnvInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_paired_env = /** @type {((inputs: Common_Paired_EnvInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_Paired_EnvInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_paired_env(inputs)
	return __en.common_paired_env(inputs)
});
/**
* | output |
* | --- |
* | "Refresh" |
*
* @param {Common_RefreshInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_refresh = /** @type {((inputs?: Common_RefreshInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_RefreshInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_refresh(inputs)
	return __en.common_refresh(inputs)
});
/**
* | output |
* | --- |
* | "Remove" |
*
* @param {Common_RemoveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_remove = /** @type {((inputs?: Common_RemoveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_RemoveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_remove(inputs)
	return __en.common_remove(inputs)
});
/**
* | output |
* | --- |
* | "Repair" |
*
* @param {Common_RepairInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_repair = /** @type {((inputs?: Common_RepairInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_RepairInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_repair(inputs)
	return __en.common_repair(inputs)
});
/**
* | output |
* | --- |
* | "Retry" |
*
* @param {Common_RetryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_retry = /** @type {((inputs?: Common_RetryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_RetryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_retry(inputs)
	return __en.common_retry(inputs)
});
/**
* | output |
* | --- |
* | "Save" |
*
* @param {Common_SaveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_save = /** @type {((inputs?: Common_SaveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_SaveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_save(inputs)
	return __en.common_save(inputs)
});
/**
* | output |
* | --- |
* | "Settings" |
*
* @param {Common_SettingsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_settings = /** @type {((inputs?: Common_SettingsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_SettingsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_settings(inputs)
	return __en.common_settings(inputs)
});
/**
* | output |
* | --- |
* | "Submitting…" |
*
* @param {Common_SubmittingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_submitting = /** @type {((inputs?: Common_SubmittingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_SubmittingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_submitting(inputs)
	return __en.common_submitting(inputs)
});
/**
* | output |
* | --- |
* | "Syncing…" |
*
* @param {Common_SyncingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_syncing = /** @type {((inputs?: Common_SyncingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_SyncingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_syncing(inputs)
	return __en.common_syncing(inputs)
});
/**
* | output |
* | --- |
* | "Test" |
*
* @param {Common_TestInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_test = /** @type {((inputs?: Common_TestInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_TestInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_test(inputs)
	return __en.common_test(inputs)
});
/**
* | output |
* | --- |
* | "Testing…" |
*
* @param {Common_TestingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_testing = /** @type {((inputs?: Common_TestingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_TestingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_testing(inputs)
	return __en.common_testing(inputs)
});
/**
* | output |
* | --- |
* | "Discard" |
*
* @param {Common_UndoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_undo = /** @type {((inputs?: Common_UndoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_UndoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_undo(inputs)
	return __en.common_undo(inputs)
});
/**
* | output |
* | --- |
* | "Unknown time" |
*
* @param {Common_Unknown_TimeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_unknown_time = /** @type {((inputs?: Common_Unknown_TimeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_Unknown_TimeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_unknown_time(inputs)
	return __en.common_unknown_time(inputs)
});
/**
* | output |
* | --- |
* | "Unsaved" |
*
* @param {Common_UnsavedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_unsaved = /** @type {((inputs?: Common_UnsavedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_UnsavedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_unsaved(inputs)
	return __en.common_unsaved(inputs)
});
/**
* | output |
* | --- |
* | "Upgrade" |
*
* @param {Common_UpgradeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_upgrade = /** @type {((inputs?: Common_UpgradeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_UpgradeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_upgrade(inputs)
	return __en.common_upgrade(inputs)
});
/**
* | output |
* | --- |
* | "Upgrading…" |
*
* @param {Common_UpgradingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const common_upgrading = /** @type {((inputs?: Common_UpgradingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Common_UpgradingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.common_upgrading(inputs)
	return __en.common_upgrading(inputs)
});
/**
* | output |
* | --- |
* | "Accept" |
*
* @param {Delegation_AcceptInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_accept = /** @type {((inputs?: Delegation_AcceptInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_AcceptInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_accept(inputs)
	return __en.delegation_accept(inputs)
});
/**
* | output |
* | --- |
* | "Accepted" |
*
* @param {Delegation_AcceptedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_accepted = /** @type {((inputs?: Delegation_AcceptedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_AcceptedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_accepted(inputs)
	return __en.delegation_accepted(inputs)
});
/**
* | output |
* | --- |
* | "Allow delegation in this repo" |
*
* @param {Delegation_Allow_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_allow_repo = /** @type {((inputs?: Delegation_Allow_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Allow_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_allow_repo(inputs)
	return __en.delegation_allow_repo(inputs)
});
/**
* | output |
* | --- |
* | "Run compensation command manually" |
*
* @param {Delegation_Comp_Command_FallbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_comp_command_fallback = /** @type {((inputs?: Delegation_Comp_Command_FallbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Comp_Command_FallbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_comp_command_fallback(inputs)
	return __en.delegation_comp_command_fallback(inputs)
});
/**
* | output |
* | --- |
* | "Suggested rollback command (manual)" |
*
* @param {Delegation_Comp_Command_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_comp_command_label = /** @type {((inputs?: Delegation_Comp_Command_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Comp_Command_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_comp_command_label(inputs)
	return __en.delegation_comp_command_label(inputs)
});
/**
* | output |
* | --- |
* | "Base {sha} · reverts decision commits only" |
*
* @param {Delegation_Comp_Git_Revert_DetailInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_comp_git_revert_detail = /** @type {((inputs: Delegation_Comp_Git_Revert_DetailInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Comp_Git_Revert_DetailInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_comp_git_revert_detail(inputs)
	return __en.delegation_comp_git_revert_detail(inputs)
});
/**
* | output |
* | --- |
* | "Attributed commit revert" |
*
* @param {Delegation_Comp_Git_Revert_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_comp_git_revert_label = /** @type {((inputs?: Delegation_Comp_Git_Revert_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Comp_Git_Revert_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_comp_git_revert_label(inputs)
	return __en.delegation_comp_git_revert_label(inputs)
});
/**
* | output |
* | --- |
* | "Review and roll back manually" |
*
* @param {Delegation_Comp_Manual_FallbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_comp_manual_fallback = /** @type {((inputs?: Delegation_Comp_Manual_FallbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Comp_Manual_FallbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_comp_manual_fallback(inputs)
	return __en.delegation_comp_manual_fallback(inputs)
});
/**
* | output |
* | --- |
* | "Manual handling" |
*
* @param {Delegation_Comp_Manual_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_comp_manual_label = /** @type {((inputs?: Delegation_Comp_Manual_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Comp_Manual_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_comp_manual_label(inputs)
	return __en.delegation_comp_manual_label(inputs)
});
/**
* | output |
* | --- |
* | "Copied {fileName}" |
*
* @param {Delegation_Copied_DemoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_copied_demo = /** @type {((inputs: Delegation_Copied_DemoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Copied_DemoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_copied_demo(inputs)
	return __en.delegation_copied_demo(inputs)
});
/**
* | output |
* | --- |
* | "Copy code" |
*
* @param {Delegation_Copy_CodeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_copy_code = /** @type {((inputs?: Delegation_Copy_CodeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Copy_CodeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_copy_code(inputs)
	return __en.delegation_copy_code(inputs)
});
/**
* | output |
* | --- |
* | "Custom script (optional, overrides quiet window)" |
*
* @param {Delegation_Custom_Script_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_custom_script_label = /** @type {((inputs?: Delegation_Custom_Script_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Custom_Script_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_custom_script_label(inputs)
	return __en.delegation_custom_script_label(inputs)
});
/**
* | output |
* | --- |
* | "Custom script path" |
*
* @param {Delegation_Custom_Script_Path_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_custom_script_path_aria = /** @type {((inputs?: Delegation_Custom_Script_Path_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Custom_Script_Path_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_custom_script_path_aria(inputs)
	return __en.delegation_custom_script_path_aria(inputs)
});
/**
* | output |
* | --- |
* | "Custom IANA timezone" |
*
* @param {Delegation_Custom_Tz_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_custom_tz_label = /** @type {((inputs?: Delegation_Custom_Tz_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Custom_Tz_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_custom_tz_label(inputs)
	return __en.delegation_custom_tz_label(inputs)
});
/**
* | output |
* | --- |
* | "Other IANA timezone…" |
*
* @param {Delegation_Custom_Tz_OptionInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_custom_tz_option = /** @type {((inputs?: Delegation_Custom_Tz_OptionInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Custom_Tz_OptionInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_custom_tz_option(inputs)
	return __en.delegation_custom_tz_option(inputs)
});
/**
* | output |
* | --- |
* | "e.g. Europe/Amsterdam" |
*
* @param {Delegation_Custom_Tz_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_custom_tz_placeholder = /** @type {((inputs?: Delegation_Custom_Tz_PlaceholderInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Custom_Tz_PlaceholderInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_custom_tz_placeholder(inputs)
	return __en.delegation_custom_tz_placeholder(inputs)
});
/**
* | output |
* | --- |
* | "Hide examples" |
*
* @param {Delegation_Demo_HideInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_hide = /** @type {((inputs?: Delegation_Demo_HideInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_HideInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_hide(inputs)
	return __en.delegation_demo_hide(inputs)
});
/**
* | output |
* | --- |
* | "Save to {path}, click \"Use path\", then click \"Test\" (or enter your actual path)." |
*
* @param {Delegation_Demo_Hint_SaveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_hint_save = /** @type {((inputs: Delegation_Demo_Hint_SaveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_Hint_SaveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_hint_save(inputs)
	return __en.delegation_demo_hint_save(inputs)
});
/**
* | output |
* | --- |
* | "China holidays" |
*
* @param {Delegation_Demo_Holiday_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_holiday_label = /** @type {((inputs?: Delegation_Demo_Holiday_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_Holiday_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_holiday_label(inputs)
	return __en.delegation_demo_holiday_label(inputs)
});
/**
* | output |
* | --- |
* | "Delegate on statutory holidays & weekends; use quiet window on makeup workdays" |
*
* @param {Delegation_Demo_Holiday_SummaryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_holiday_summary = /** @type {((inputs?: Delegation_Demo_Holiday_SummaryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_Holiday_SummaryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_holiday_summary(inputs)
	return __en.delegation_demo_holiday_summary(inputs)
});
/**
* | output |
* | --- |
* | "{summary}. Supports .mjs / .js / .py / .ps1 or executables returning resting / online / default or one-line JSON within 2s (reads OWLGATE_TIMEZONE, OWLGATE_N..." |
*
* @param {Delegation_Demo_ProtocolInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_protocol = /** @type {((inputs: Delegation_Demo_ProtocolInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_ProtocolInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_protocol(inputs)
	return __en.delegation_demo_protocol(inputs)
});
/**
* | output |
* | --- |
* | "Save failed; copied {fileName} to clipboard" |
*
* @param {Delegation_Demo_Save_Failed_CopiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_save_failed_copied = /** @type {((inputs: Delegation_Demo_Save_Failed_CopiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_Save_Failed_CopiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_save_failed_copied(inputs)
	return __en.delegation_demo_save_failed_copied(inputs)
});
/**
* | output |
* | --- |
* | "Saved {fileName}; if saved under ~/.config/owlgate/probes/, click \"Use path\" then \"Test\"" |
*
* @param {Delegation_Demo_SavedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_saved = /** @type {((inputs: Delegation_Demo_SavedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_SavedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_saved(inputs)
	return __en.delegation_demo_saved(inputs)
});
/**
* | output |
* | --- |
* | "Examples" |
*
* @param {Delegation_Demo_ShowInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_show = /** @type {((inputs?: Delegation_Demo_ShowInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_ShowInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_show(inputs)
	return __en.delegation_demo_show(inputs)
});
/**
* | output |
* | --- |
* | "Minimal example" |
*
* @param {Delegation_Demo_Weekend_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_weekend_label = /** @type {((inputs?: Delegation_Demo_Weekend_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_Weekend_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_weekend_label(inputs)
	return __en.delegation_demo_weekend_label(inputs)
});
/**
* | output |
* | --- |
* | "Delegate all day on weekends; follow quiet window on weekdays" |
*
* @param {Delegation_Demo_Weekend_SummaryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_demo_weekend_summary = /** @type {((inputs?: Delegation_Demo_Weekend_SummaryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Demo_Weekend_SummaryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_demo_weekend_summary(inputs)
	return __en.delegation_demo_weekend_summary(inputs)
});
/**
* | output |
* | --- |
* | "Close delegation drawer" |
*
* @param {Delegation_Drawer_CloseInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_drawer_close = /** @type {((inputs?: Delegation_Drawer_CloseInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Drawer_CloseInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_drawer_close(inputs)
	return __en.delegation_drawer_close(inputs)
});
/**
* | output |
* | --- |
* | "Returns to online automatically on expiry; L2 red lines are never delegated" |
*
* @param {Delegation_Drawer_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_drawer_hint = /** @type {((inputs?: Delegation_Drawer_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Drawer_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_drawer_hint(inputs)
	return __en.delegation_drawer_hint(inputs)
});
/**
* | output |
* | --- |
* | "Grant delegation lease" |
*
* @param {Delegation_Drawer_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_drawer_title = /** @type {((inputs?: Delegation_Drawer_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Drawer_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_drawer_title(inputs)
	return __en.delegation_drawer_title(inputs)
});
/**
* | output |
* | --- |
* | "Invalid timezone: {tz} (use an IANA timezone such as Asia/Shanghai)" |
*
* @param {Delegation_Err_Invalid_TzInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_err_invalid_tz = /** @type {((inputs: Delegation_Err_Invalid_TzInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Err_Invalid_TzInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_err_invalid_tz(inputs)
	return __en.delegation_err_invalid_tz(inputs)
});
/**
* | output |
* | --- |
* | "Quiet window must be HH:MM-HH:MM (e.g. 23:00-08:30)" |
*
* @param {Delegation_Err_Window_FormatInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_err_window_format = /** @type {((inputs?: Delegation_Err_Window_FormatInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Err_Window_FormatInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_err_window_format(inputs)
	return __en.delegation_err_window_format(inputs)
});
/**
* | output |
* | --- |
* | "Quiet window hours must be 00-23 and minutes 00-59" |
*
* @param {Delegation_Err_Window_RangeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_err_window_range = /** @type {((inputs?: Delegation_Err_Window_RangeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Err_Window_RangeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_err_window_range(inputs)
	return __en.delegation_err_window_range(inputs)
});
/**
* | output |
* | --- |
* | "Quiet window start and end cannot be identical" |
*
* @param {Delegation_Err_Window_SameInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_err_window_same = /** @type {((inputs?: Delegation_Err_Window_SameInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Err_Window_SameInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_err_window_same(inputs)
	return __en.delegation_err_window_same(inputs)
});
/**
* | output |
* | --- |
* | "Use path" |
*
* @param {Delegation_Fill_PathInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_fill_path = /** @type {((inputs?: Delegation_Fill_PathInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Fill_PathInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_fill_path(inputs)
	return __en.delegation_fill_path(inputs)
});
/**
* | output |
* | --- |
* | "Delegate" |
*
* @param {Delegation_Footer_BtnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_btn = /** @type {((inputs?: Delegation_Footer_BtnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_BtnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_btn(inputs)
	return __en.delegation_footer_btn(inputs)
});
/**
* | output |
* | --- |
* | "Grant a time-bounded delegation lease" |
*
* @param {Delegation_Footer_Btn_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_btn_tip = /** @type {((inputs?: Delegation_Footer_Btn_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_Btn_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_btn_tip(inputs)
	return __en.delegation_footer_btn_tip(inputs)
});
/**
* | output |
* | --- |
* | "Go online" |
*
* @param {Delegation_Footer_Go_OnlineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_go_online = /** @type {((inputs?: Delegation_Footer_Go_OnlineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_Go_OnlineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_go_online(inputs)
	return __en.delegation_footer_go_online(inputs)
});
/**
* | output |
* | --- |
* | "Delegated; click to return online" |
*
* @param {Delegation_Footer_Go_Online_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_go_online_tip = /** @type {((inputs?: Delegation_Footer_Go_Online_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_Go_Online_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_go_online_tip(inputs)
	return __en.delegation_footer_go_online_tip(inputs)
});
/**
* | output |
* | --- |
* | "Revoke lease" |
*
* @param {Delegation_Footer_RevokeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_revoke = /** @type {((inputs?: Delegation_Footer_RevokeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_RevokeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_revoke(inputs)
	return __en.delegation_footer_revoke(inputs)
});
/**
* | output |
* | --- |
* | "Active lease; click to revoke and return online" |
*
* @param {Delegation_Footer_Revoke_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_revoke_tip = /** @type {((inputs?: Delegation_Footer_Revoke_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_Revoke_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_revoke_tip(inputs)
	return __en.delegation_footer_revoke_tip(inputs)
});
/**
* | output |
* | --- |
* | "Revoking…" |
*
* @param {Delegation_Footer_RevokingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_footer_revoking = /** @type {((inputs?: Delegation_Footer_RevokingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Footer_RevokingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_footer_revoking(inputs)
	return __en.delegation_footer_revoking(inputs)
});
/**
* | output |
* | --- |
* | "Grant lease" |
*
* @param {Delegation_Grant_BtnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_grant_btn = /** @type {((inputs?: Delegation_Grant_BtnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Grant_BtnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_grant_btn(inputs)
	return __en.delegation_grant_btn(inputs)
});
/**
* | output |
* | --- |
* | "Failed to grant delegation lease" |
*
* @param {Delegation_Grant_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_grant_failed = /** @type {((inputs?: Delegation_Grant_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Grant_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_grant_failed(inputs)
	return __en.delegation_grant_failed(inputs)
});
/**
* | output |
* | --- |
* | "Delegation lease granted" |
*
* @param {Delegation_GrantedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_granted = /** @type {((inputs?: Delegation_GrantedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_GrantedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_granted(inputs)
	return __en.delegation_granted(inputs)
});
/**
* | output |
* | --- |
* | "Lease granted; {count} remote host(s) skipped" |
*
* @param {Delegation_Granted_Partial_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_granted_partial_title = /** @type {((inputs: Delegation_Granted_Partial_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Granted_Partial_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_granted_partial_title(inputs)
	return __en.delegation_granted_partial_title(inputs)
});
/**
* | output |
* | --- |
* | "Delegation lease granted ({count} remote host(s) skipped: {hosts})" |
*
* @param {Delegation_Granted_With_SkipsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_granted_with_skips = /** @type {((inputs: Delegation_Granted_With_SkipsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Granted_With_SkipsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_granted_with_skips(inputs)
	return __en.delegation_granted_with_skips(inputs)
});
/**
* | output |
* | --- |
* | "Granting…" |
*
* @param {Delegation_GrantingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_granting = /** @type {((inputs?: Delegation_GrantingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_GrantingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_granting(inputs)
	return __en.delegation_granting(inputs)
});
/**
* | output |
* | --- |
* | "{count}" |
*
* @param {Delegation_Pending_CountInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_pending_count = /** @type {((inputs: Delegation_Pending_CountInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Pending_CountInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_pending_count(inputs)
	return __en.delegation_pending_count(inputs)
});
/**
* | output |
* | --- |
* | "Pending delegated decisions" |
*
* @param {Delegation_Pending_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_pending_title = /** @type {((inputs?: Delegation_Pending_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Pending_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_pending_title(inputs)
	return __en.delegation_pending_title(inputs)
});
/**
* | output |
* | --- |
* | "Quiet window" |
*
* @param {Delegation_Quiet_Window_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_quiet_window_label = /** @type {((inputs?: Delegation_Quiet_Window_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Quiet_Window_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_quiet_window_label(inputs)
	return __en.delegation_quiet_window_label(inputs)
});
/**
* | output |
* | --- |
* | "Delegation is disabled in this repository (delegation.enabled = false)." |
*
* @param {Delegation_Reason_Disabled_In_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_disabled_in_repo = /** @type {((inputs?: Delegation_Reason_Disabled_In_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Disabled_In_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_disabled_in_repo(inputs)
	return __en.delegation_reason_disabled_in_repo(inputs)
});
/**
* | output |
* | --- |
* | "Matched active delegation lease {leaseId} (remaining quota {remaining}/{max})." |
*
* @param {Delegation_Reason_Lease_ActiveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_lease_active = /** @type {((inputs: Delegation_Reason_Lease_ActiveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Lease_ActiveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_lease_active(inputs)
	return __en.delegation_reason_lease_active(inputs)
});
/**
* | output |
* | --- |
* | "Delegation lease {leaseId} decision quota exhausted ({used}/{max})." |
*
* @param {Delegation_Reason_Lease_Budget_ExhaustedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_lease_budget_exhausted = /** @type {((inputs: Delegation_Reason_Lease_Budget_ExhaustedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Lease_Budget_ExhaustedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_lease_budget_exhausted(inputs)
	return __en.delegation_reason_lease_budget_exhausted(inputs)
});
/**
* | output |
* | --- |
* | "Online; L1 decisions require human confirmation." |
*
* @param {Delegation_Reason_Online_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_online_default = /** @type {((inputs?: Delegation_Reason_Online_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Online_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_online_default(inputs)
	return __en.delegation_reason_online_default(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate dispatch is paused." |
*
* @param {Delegation_Reason_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_paused = /** @type {((inputs?: Delegation_Reason_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_paused(inputs)
	return __en.delegation_reason_paused(inputs)
});
/**
* | output |
* | --- |
* | "PEP rejected automatic delegation." |
*
* @param {Delegation_Reason_Pep_BlockedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_pep_blocked = /** @type {((inputs?: Delegation_Reason_Pep_BlockedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Pep_BlockedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_pep_blocked(inputs)
	return __en.delegation_reason_pep_blocked(inputs)
});
/**
* | output |
* | --- |
* | "Path validation failed: {detail}" |
*
* @param {Delegation_Reason_Pep_Invalid_PathInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_pep_invalid_path = /** @type {((inputs: Delegation_Reason_Pep_Invalid_PathInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Pep_Invalid_PathInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_pep_invalid_path(inputs)
	return __en.delegation_reason_pep_invalid_path(inputs)
});
/**
* | output |
* | --- |
* | "Matched L2 red line ({rules}); escalated to human." |
*
* @param {Delegation_Reason_Pep_L2_RiskInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_pep_l2_risk = /** @type {((inputs: Delegation_Reason_Pep_L2_RiskInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Pep_L2_RiskInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_pep_l2_risk(inputs)
	return __en.delegation_reason_pep_l2_risk(inputs)
});
/**
* | output |
* | --- |
* | "Affected paths outside delegation.allowed_paths: {paths}" |
*
* @param {Delegation_Reason_Pep_Outside_Allowed_PathsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_pep_outside_allowed_paths = /** @type {((inputs: Delegation_Reason_Pep_Outside_Allowed_PathsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Pep_Outside_Allowed_PathsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_pep_outside_allowed_paths(inputs)
	return __en.delegation_reason_pep_outside_allowed_paths(inputs)
});
/**
* | output |
* | --- |
* | "Within default quiet window ({start}-{end} {timezone})." |
*
* @param {Delegation_Reason_Quiet_WindowInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_quiet_window = /** @type {((inputs: Delegation_Reason_Quiet_WindowInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Quiet_WindowInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_quiet_window(inputs)
	return __en.delegation_reason_quiet_window(inputs)
});
/**
* | output |
* | --- |
* | "Custom script selected online mode." |
*
* @param {Delegation_Reason_Script_OnlineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_script_online = /** @type {((inputs?: Delegation_Reason_Script_OnlineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Script_OnlineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_script_online(inputs)
	return __en.delegation_reason_script_online(inputs)
});
/**
* | output |
* | --- |
* | "Custom script selected online: {detail}" |
*
* @param {Delegation_Reason_Script_Online_DetailInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_script_online_detail = /** @type {((inputs: Delegation_Reason_Script_Online_DetailInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Script_Online_DetailInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_script_online_detail(inputs)
	return __en.delegation_reason_script_online_detail(inputs)
});
/**
* | output |
* | --- |
* | "Custom script selected resting mode." |
*
* @param {Delegation_Reason_Script_RestingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_script_resting = /** @type {((inputs?: Delegation_Reason_Script_RestingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Script_RestingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_script_resting(inputs)
	return __en.delegation_reason_script_resting(inputs)
});
/**
* | output |
* | --- |
* | "Custom script selected resting: {detail}" |
*
* @param {Delegation_Reason_Script_Resting_DetailInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_reason_script_resting_detail = /** @type {((inputs: Delegation_Reason_Script_Resting_DetailInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Reason_Script_Resting_DetailInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_reason_script_resting_detail(inputs)
	return __en.delegation_reason_script_resting_detail(inputs)
});
/**
* | output |
* | --- |
* | "Window and script inherit from global; disabling escalates all repo decisions to human. L2 red lines (policy/l2-rules.yaml) are never delegated." |
*
* @param {Delegation_Repo_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_repo_hint = /** @type {((inputs?: Delegation_Repo_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Repo_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_repo_hint(inputs)
	return __en.delegation_repo_hint(inputs)
});
/**
* | output |
* | --- |
* | "Decision accepted" |
*
* @param {Delegation_Review_Accept_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_review_accept_ok = /** @type {((inputs?: Delegation_Review_Accept_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Review_Accept_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_review_accept_ok(inputs)
	return __en.delegation_review_accept_ok(inputs)
});
/**
* | output |
* | --- |
* | "Failed to submit decision review" |
*
* @param {Delegation_Review_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_review_failed = /** @type {((inputs?: Delegation_Review_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Review_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_review_failed(inputs)
	return __en.delegation_review_failed(inputs)
});
/**
* | output |
* | --- |
* | "Decision rolled back" |
*
* @param {Delegation_Review_Rollback_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_review_rollback_ok = /** @type {((inputs?: Delegation_Review_Rollback_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Review_Rollback_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_review_rollback_ok(inputs)
	return __en.delegation_review_rollback_ok(inputs)
});
/**
* | output |
* | --- |
* | "Failed to revoke delegation lease" |
*
* @param {Delegation_Revoke_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_revoke_failed = /** @type {((inputs?: Delegation_Revoke_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Revoke_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_revoke_failed(inputs)
	return __en.delegation_revoke_failed(inputs)
});
/**
* | output |
* | --- |
* | "Delegation lease revoked; back online" |
*
* @param {Delegation_RevokedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_revoked = /** @type {((inputs?: Delegation_RevokedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_RevokedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_revoked(inputs)
	return __en.delegation_revoked(inputs)
});
/**
* | output |
* | --- |
* | "Roll back" |
*
* @param {Delegation_RollbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_rollback = /** @type {((inputs?: Delegation_RollbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_RollbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_rollback(inputs)
	return __en.delegation_rollback(inputs)
});
/**
* | output |
* | --- |
* | "Rolled back" |
*
* @param {Delegation_Rolled_BackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_rolled_back = /** @type {((inputs?: Delegation_Rolled_BackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Rolled_BackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_rolled_back(inputs)
	return __en.delegation_rolled_back(inputs)
});
/**
* | output |
* | --- |
* | "Save file" |
*
* @param {Delegation_Save_FileInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_save_file = /** @type {((inputs?: Delegation_Save_FileInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Save_FileInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_save_file(inputs)
	return __en.delegation_save_file(inputs)
});
/**
* | output |
* | --- |
* | "All repos on this host" |
*
* @param {Delegation_Scope_GlobalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_scope_global = /** @type {((inputs?: Delegation_Scope_GlobalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Scope_GlobalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_scope_global(inputs)
	return __en.delegation_scope_global(inputs)
});
/**
* | output |
* | --- |
* | "Current repo only" |
*
* @param {Delegation_Scope_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_scope_repo = /** @type {((inputs?: Delegation_Scope_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Scope_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_scope_repo(inputs)
	return __en.delegation_scope_repo(inputs)
});
/**
* | output |
* | --- |
* | "Script error · {detail}" |
*
* @param {Delegation_Script_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_err = /** @type {((inputs: Delegation_Script_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_err(inputs)
	return __en.delegation_script_err(inputs)
});
/**
* | output |
* | --- |
* | "fell back to quiet window" |
*
* @param {Delegation_Script_Err_FallbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_err_fallback = /** @type {((inputs?: Delegation_Script_Err_FallbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_Err_FallbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_err_fallback(inputs)
	return __en.delegation_script_err_fallback(inputs)
});
/**
* | output |
* | --- |
* | "Script OK · {state}" |
*
* @param {Delegation_Script_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_ok = /** @type {((inputs: Delegation_Script_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_ok(inputs)
	return __en.delegation_script_ok(inputs)
});
/**
* | output |
* | --- |
* | "Script OK · {state} ({reason})" |
*
* @param {Delegation_Script_Ok_ReasonInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_ok_reason = /** @type {((inputs: Delegation_Script_Ok_ReasonInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_Ok_ReasonInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_ok_reason(inputs)
	return __en.delegation_script_ok_reason(inputs)
});
/**
* | output |
* | --- |
* | "Fall back to quiet window" |
*
* @param {Delegation_Script_State_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_state_default = /** @type {((inputs?: Delegation_Script_State_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_State_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_state_default(inputs)
	return __en.delegation_script_state_default(inputs)
});
/**
* | output |
* | --- |
* | "Online" |
*
* @param {Delegation_Script_State_OnlineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_state_online = /** @type {((inputs?: Delegation_Script_State_OnlineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_State_OnlineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_state_online(inputs)
	return __en.delegation_script_state_online(inputs)
});
/**
* | output |
* | --- |
* | "Delegated" |
*
* @param {Delegation_Script_State_RestingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_state_resting = /** @type {((inputs?: Delegation_Script_State_RestingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_State_RestingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_state_resting(inputs)
	return __en.delegation_script_state_resting(inputs)
});
/**
* | output |
* | --- |
* | "Script test failed" |
*
* @param {Delegation_Script_Test_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_test_failed = /** @type {((inputs?: Delegation_Script_Test_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_Test_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_test_failed(inputs)
	return __en.delegation_script_test_failed(inputs)
});
/**
* | output |
* | --- |
* | "Testing script…" |
*
* @param {Delegation_Script_TestingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_testing = /** @type {((inputs?: Delegation_Script_TestingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_TestingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_testing(inputs)
	return __en.delegation_script_testing(inputs)
});
/**
* | output |
* | --- |
* | "Uses quiet window when unset" |
*
* @param {Delegation_Script_UnconfiguredInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_unconfigured = /** @type {((inputs?: Delegation_Script_UnconfiguredInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_UnconfiguredInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_unconfigured(inputs)
	return __en.delegation_script_unconfigured(inputs)
});
/**
* | output |
* | --- |
* | "Not tested · outputs online / resting / default" |
*
* @param {Delegation_Script_UntestedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_script_untested = /** @type {((inputs?: Delegation_Script_UntestedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Script_UntestedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_script_untested(inputs)
	return __en.delegation_script_untested(inputs)
});
/**
* | output |
* | --- |
* | "Delegation" |
*
* @param {Delegation_Section_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_section_title = /** @type {((inputs?: Delegation_Section_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Section_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_section_title(inputs)
	return __en.delegation_section_title(inputs)
});
/**
* | output |
* | --- |
* | "Custom script" |
*
* @param {Delegation_Summary_Custom_ScriptInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_summary_custom_script = /** @type {((inputs?: Delegation_Summary_Custom_ScriptInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Summary_Custom_ScriptInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_summary_custom_script(inputs)
	return __en.delegation_summary_custom_script(inputs)
});
/**
* | output |
* | --- |
* | "No quiet window" |
*
* @param {Delegation_Summary_No_WindowInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_summary_no_window = /** @type {((inputs?: Delegation_Summary_No_WindowInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Summary_No_WindowInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_summary_no_window(inputs)
	return __en.delegation_summary_no_window(inputs)
});
/**
* | output |
* | --- |
* | "Allowed · inherits global" |
*
* @param {Delegation_Summary_Repo_Allowed_InheritInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_summary_repo_allowed_inherit = /** @type {((inputs?: Delegation_Summary_Repo_Allowed_InheritInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Summary_Repo_Allowed_InheritInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_summary_repo_allowed_inherit(inputs)
	return __en.delegation_summary_repo_allowed_inherit(inputs)
});
/**
* | output |
* | --- |
* | "Allowed · {window}" |
*
* @param {Delegation_Summary_Repo_Allowed_WindowInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_summary_repo_allowed_window = /** @type {((inputs: Delegation_Summary_Repo_Allowed_WindowInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Summary_Repo_Allowed_WindowInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_summary_repo_allowed_window(inputs)
	return __en.delegation_summary_repo_allowed_window(inputs)
});
/**
* | output |
* | --- |
* | "Disabled in repo" |
*
* @param {Delegation_Summary_Repo_DisabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_summary_repo_disabled = /** @type {((inputs?: Delegation_Summary_Repo_DisabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Summary_Repo_DisabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_summary_repo_disabled(inputs)
	return __en.delegation_summary_repo_disabled(inputs)
});
/**
* | output |
* | --- |
* | "Temporary lease active" |
*
* @param {Delegation_Summary_Temp_LeaseInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_summary_temp_lease = /** @type {((inputs?: Delegation_Summary_Temp_LeaseInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Summary_Temp_LeaseInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_summary_temp_lease(inputs)
	return __en.delegation_summary_temp_lease(inputs)
});
/**
* | output |
* | --- |
* | "Also sync to connected remote hosts" |
*
* @param {Delegation_Sync_RemoteInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_sync_remote = /** @type {((inputs?: Delegation_Sync_RemoteInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Sync_RemoteInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_sync_remote(inputs)
	return __en.delegation_sync_remote(inputs)
});
/**
* | output |
* | --- |
* | "2h" |
*
* @param {Delegation_Ttl_2hInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_ttl_2h = /** @type {((inputs?: Delegation_Ttl_2hInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Ttl_2hInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_ttl_2h(inputs)
	return __en.delegation_ttl_2h(inputs)
});
/**
* | output |
* | --- |
* | "4h" |
*
* @param {Delegation_Ttl_4hInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_ttl_4h = /** @type {((inputs?: Delegation_Ttl_4hInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Ttl_4hInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_ttl_4h(inputs)
	return __en.delegation_ttl_4h(inputs)
});
/**
* | output |
* | --- |
* | "8h" |
*
* @param {Delegation_Ttl_8hInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_ttl_8h = /** @type {((inputs?: Delegation_Ttl_8hInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Ttl_8hInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_ttl_8h(inputs)
	return __en.delegation_ttl_8h(inputs)
});
/**
* | output |
* | --- |
* | "Until 09:00" |
*
* @param {Delegation_Ttl_Until_0900Inputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_ttl_until_0900 = /** @type {((inputs?: Delegation_Ttl_Until_0900Inputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Ttl_Until_0900Inputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_ttl_until_0900(inputs)
	return __en.delegation_ttl_until_0900(inputs)
});
/**
* | output |
* | --- |
* | "{label} (current)" |
*
* @param {Delegation_Tz_CurrentInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_tz_current = /** @type {((inputs: Delegation_Tz_CurrentInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Tz_CurrentInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_tz_current(inputs)
	return __en.delegation_tz_current(inputs)
});
/**
* | output |
* | --- |
* | "Timezone" |
*
* @param {Delegation_Tz_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_tz_label = /** @type {((inputs?: Delegation_Tz_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Tz_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_tz_label(inputs)
	return __en.delegation_tz_label(inputs)
});
/**
* | output |
* | --- |
* | "{label} (system)" |
*
* @param {Delegation_Tz_LocalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const delegation_tz_local = /** @type {((inputs: Delegation_Tz_LocalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Delegation_Tz_LocalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.delegation_tz_local(inputs)
	return __en.delegation_tz_local(inputs)
});
/**
* | output |
* | --- |
* | "Pause dispatch" |
*
* @param {Footer_Pause_DispatchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const footer_pause_dispatch = /** @type {((inputs?: Footer_Pause_DispatchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Footer_Pause_DispatchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.footer_pause_dispatch(inputs)
	return __en.footer_pause_dispatch(inputs)
});
/**
* | output |
* | --- |
* | "Resume dispatch" |
*
* @param {Footer_Resume_DispatchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const footer_resume_dispatch = /** @type {((inputs?: Footer_Resume_DispatchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Footer_Resume_DispatchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.footer_resume_dispatch(inputs)
	return __en.footer_resume_dispatch(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Branch source patch matches passed review {caseId} ({sha7}), allowed through. If remote requires checks, run `owlgate review` after pushing to sync ..." |
*
* @param {Gate_Notify_Carry_Forward_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_carry_forward_body = /** @type {((inputs: Gate_Notify_Carry_Forward_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Carry_Forward_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_carry_forward_body(inputs)
	return __en.gate_notify_carry_forward_body(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Carried forward review pass from {sha7}" |
*
* @param {Gate_Notify_Carry_Forward_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_carry_forward_title = /** @type {((inputs: Gate_Notify_Carry_Forward_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Carry_Forward_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_carry_forward_title(inputs)
	return __en.gate_notify_carry_forward_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Repo delegation override conflicts with global policy (still blocking)" |
*
* @param {Gate_Notify_Delegation_Conflict_Blocking_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_delegation_conflict_blocking_title = /** @type {((inputs?: Gate_Notify_Delegation_Conflict_Blocking_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Delegation_Conflict_Blocking_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_delegation_conflict_blocking_title(inputs)
	return __en.gate_notify_delegation_conflict_blocking_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Repo delegation override conflicts with global policy (enforcing global bounds)" |
*
* @param {Gate_Notify_Delegation_Conflict_Enforcing_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_delegation_conflict_enforcing_title = /** @type {((inputs?: Gate_Notify_Delegation_Conflict_Enforcing_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Delegation_Conflict_Enforcing_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_delegation_conflict_enforcing_title(inputs)
	return __en.gate_notify_delegation_conflict_enforcing_title(inputs)
});
/**
* | output |
* | --- |
* | "Global policy {path} includes relaxations: {detail}" |
*
* @param {Gate_Notify_Global_Relaxed_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_global_relaxed_body = /** @type {((inputs: Gate_Notify_Global_Relaxed_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Global_Relaxed_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_global_relaxed_body(inputs)
	return __en.gate_notify_global_relaxed_body(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Global policy relaxed default gates" |
*
* @param {Gate_Notify_Global_Relaxed_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_global_relaxed_title = /** @type {((inputs?: Gate_Notify_Global_Relaxed_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Global_Relaxed_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_global_relaxed_title(inputs)
	return __en.gate_notify_global_relaxed_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Invalid global policy (ignored global layer; gating active)" |
*
* @param {Gate_Notify_Invalid_Global_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_invalid_global_title = /** @type {((inputs?: Gate_Notify_Invalid_Global_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Invalid_Global_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_invalid_global_title(inputs)
	return __en.gate_notify_invalid_global_title(inputs)
});
/**
* | output |
* | --- |
* | "{error}. Fix {path} and run `owlgate config show` to verify." |
*
* @param {Gate_Notify_Invalid_Layer_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_invalid_layer_body = /** @type {((inputs: Gate_Notify_Invalid_Layer_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Invalid_Layer_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_invalid_layer_body(inputs)
	return __en.gate_notify_invalid_layer_body(inputs)
});
/**
* | output |
* | --- |
* | "{error}. Fix it and run `owlgate policy test` to verify." |
*
* @param {Gate_Notify_Invalid_Policy_Allow_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_invalid_policy_allow_body = /** @type {((inputs: Gate_Notify_Invalid_Policy_Allow_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Invalid_Policy_Allow_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_invalid_policy_allow_body(inputs)
	return __en.gate_notify_invalid_policy_allow_body(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: invalid policy config (allowed through)" |
*
* @param {Gate_Notify_Invalid_Policy_Allow_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_invalid_policy_allow_title = /** @type {((inputs?: Gate_Notify_Invalid_Policy_Allow_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Invalid_Policy_Allow_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_invalid_policy_allow_title(inputs)
	return __en.gate_notify_invalid_policy_allow_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Invalid primary repo policy (ignored primary repo layer; gating active)" |
*
* @param {Gate_Notify_Invalid_Primary_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_invalid_primary_title = /** @type {((inputs?: Gate_Notify_Invalid_Primary_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Invalid_Primary_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_invalid_primary_title(inputs)
	return __en.gate_notify_invalid_primary_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Policy warnings (multi-layer)" |
*
* @param {Gate_Notify_Multi_Layer_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_multi_layer_title = /** @type {((inputs?: Gate_Notify_Multi_Layer_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Multi_Layer_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_multi_layer_title(inputs)
	return __en.gate_notify_multi_layer_title(inputs)
});
/**
* | output |
* | --- |
* | "Inherited primary repo policy {path} includes relaxations: {detail}" |
*
* @param {Gate_Notify_Primary_Relaxed_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_primary_relaxed_body = /** @type {((inputs: Gate_Notify_Primary_Relaxed_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Primary_Relaxed_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_primary_relaxed_body(inputs)
	return __en.gate_notify_primary_relaxed_body(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Primary repo policy relaxed default gates" |
*
* @param {Gate_Notify_Primary_Relaxed_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_primary_relaxed_title = /** @type {((inputs?: Gate_Notify_Primary_Relaxed_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Primary_Relaxed_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_primary_relaxed_title(inputs)
	return __en.gate_notify_primary_relaxed_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Policy file {path} uses retired key `enforce` (blocked). Remove that line and re-run review (or skip once with `owlgate review --skip --reason \"<rea..." |
*
* @param {Gate_Notify_Retired_Enforce_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_retired_enforce_body = /** @type {((inputs: Gate_Notify_Retired_Enforce_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Retired_Enforce_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_retired_enforce_body(inputs)
	return __en.gate_notify_retired_enforce_body(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Policy contains retired key (blocked)" |
*
* @param {Gate_Notify_Retired_Key_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_retired_key_title = /** @type {((inputs?: Gate_Notify_Retired_Key_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Retired_Key_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_retired_key_title(inputs)
	return __en.gate_notify_retired_key_title(inputs)
});
/**
* | output |
* | --- |
* | "owlgate: Policy file {path} uses retired key `review.reviewer_family` (blocked). Migrate to `cross_family.reviewer` and re-run review." |
*
* @param {Gate_Notify_Retired_Reviewer_Family_BodyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_notify_retired_reviewer_family_body = /** @type {((inputs: Gate_Notify_Retired_Reviewer_Family_BodyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Notify_Retired_Reviewer_Family_BodyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_notify_retired_reviewer_family_body(inputs)
	return __en.gate_notify_retired_reviewer_family_body(inputs)
});
/**
* | output |
* | --- |
* | "Built-in default policy not found (expected policy/default.yaml)." |
*
* @param {Gate_Policy_Err_Default_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_default_missing = /** @type {((inputs?: Gate_Policy_Err_Default_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Default_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_default_missing(inputs)
	return __en.gate_policy_err_default_missing(inputs)
});
/**
* | output |
* | --- |
* | "Repo policy {path} cannot relax global delegation boundary: {detail}" |
*
* @param {Gate_Policy_Err_Delegation_ConflictInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_delegation_conflict = /** @type {((inputs: Gate_Policy_Err_Delegation_ConflictInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Delegation_ConflictInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_delegation_conflict(inputs)
	return __en.gate_policy_err_delegation_conflict(inputs)
});
/**
* | output |
* | --- |
* | "Invalid repo policy {path}: personal delegation keys ({keys}) must be configured in global policy only." |
*
* @param {Gate_Policy_Err_Forbidden_Repo_KeysInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_forbidden_repo_keys = /** @type {((inputs: Gate_Policy_Err_Forbidden_Repo_KeysInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Forbidden_Repo_KeysInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_forbidden_repo_keys(inputs)
	return __en.gate_policy_err_forbidden_repo_keys(inputs)
});
/**
* | output |
* | --- |
* | "Invalid policy config in {path}: {detail}" |
*
* @param {Gate_Policy_Err_Invalid_ConfigInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_invalid_config = /** @type {((inputs: Gate_Policy_Err_Invalid_ConfigInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Invalid_ConfigInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_invalid_config(inputs)
	return __en.gate_policy_err_invalid_config(inputs)
});
/**
* | output |
* | --- |
* | "Invalid policy config in {path}: invalid IANA timezone \"{timezone}\"." |
*
* @param {Gate_Policy_Err_Invalid_TimezoneInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_invalid_timezone = /** @type {((inputs: Gate_Policy_Err_Invalid_TimezoneInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Invalid_TimezoneInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_invalid_timezone(inputs)
	return __en.gate_policy_err_invalid_timezone(inputs)
});
/**
* | output |
* | --- |
* | "Failed to read policy file {path}: {detail}" |
*
* @param {Gate_Policy_Err_IoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_io = /** @type {((inputs: Gate_Policy_Err_IoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_IoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_io(inputs)
	return __en.gate_policy_err_io(inputs)
});
/**
* | output |
* | --- |
* | "Global policy {path} cannot remove the L2 human escalation rule (INV-18)." |
*
* @param {Gate_Policy_Err_L2_Human_RemovedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_l2_human_removed = /** @type {((inputs: Gate_Policy_Err_L2_Human_RemovedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_L2_Human_RemovedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_l2_human_removed(inputs)
	return __en.gate_policy_err_l2_human_removed(inputs)
});
/**
* | output |
* | --- |
* | "Invalid merged policy config in {path}: {detail}" |
*
* @param {Gate_Policy_Err_Merged_ConfigInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_merged_config = /** @type {((inputs: Gate_Policy_Err_Merged_ConfigInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Merged_ConfigInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_merged_config(inputs)
	return __en.gate_policy_err_merged_config(inputs)
});
/**
* | output |
* | --- |
* | "Invalid merged policy after global layer {path}: {detail}" |
*
* @param {Gate_Policy_Err_Merged_GlobalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_merged_global = /** @type {((inputs: Gate_Policy_Err_Merged_GlobalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_Merged_GlobalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_merged_global(inputs)
	return __en.gate_policy_err_merged_global(inputs)
});
/**
* | output |
* | --- |
* | "Invalid YAML syntax in {path}: {detail}" |
*
* @param {Gate_Policy_Err_YamlInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_policy_err_yaml = /** @type {((inputs: Gate_Policy_Err_YamlInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Policy_Err_YamlInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_policy_err_yaml(inputs)
	return __en.gate_policy_err_yaml(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: cross_family.{role} weakened ({prev} -> {next})" |
*
* @param {Gate_Relax_Cross_FamilyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_cross_family = /** @type {((inputs: Gate_Relax_Cross_FamilyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_Cross_FamilyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_cross_family(inputs)
	return __en.gate_relax_cross_family(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: delegation.enabled re-enabled over disabled baseline" |
*
* @param {Gate_Relax_Delegation_EnabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_delegation_enabled = /** @type {((inputs?: Gate_Relax_Delegation_EnabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_Delegation_EnabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_delegation_enabled(inputs)
	return __en.gate_relax_delegation_enabled(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: delegation.allowed_paths broadened beyond baseline" |
*
* @param {Gate_Relax_Delegation_Paths_BroadenedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_delegation_paths_broadened = /** @type {((inputs?: Gate_Relax_Delegation_Paths_BroadenedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_Delegation_Paths_BroadenedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_delegation_paths_broadened(inputs)
	return __en.gate_relax_delegation_paths_broadened(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: delegation.allowed_paths removed or emptied" |
*
* @param {Gate_Relax_Delegation_Paths_RemovedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_delegation_paths_removed = /** @type {((inputs?: Gate_Relax_Delegation_Paths_RemovedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_Delegation_Paths_RemovedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_delegation_paths_removed(inputs)
	return __en.gate_relax_delegation_paths_removed(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: L2 human escalation rule removed or weakened" |
*
* @param {Gate_Relax_L2_HumanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_l2_human = /** @type {((inputs?: Gate_Relax_L2_HumanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_L2_HumanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_l2_human(inputs)
	return __en.gate_relax_l2_human(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: L2 rules removed or weakened" |
*
* @param {Gate_Relax_L2_RulesInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_l2_rules = /** @type {((inputs?: Gate_Relax_L2_RulesInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_L2_RulesInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_l2_rules(inputs)
	return __en.gate_relax_l2_rules(inputs)
});
/**
* | output |
* | --- |
* | "gate-relaxation: skip rule added or broadened" |
*
* @param {Gate_Relax_Skip_RuleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const gate_relax_skip_rule = /** @type {((inputs?: Gate_Relax_Skip_RuleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Gate_Relax_Skip_RuleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.gate_relax_skip_rule(inputs)
	return __en.gate_relax_skip_rule(inputs)
});
/**
* | output |
* | --- |
* | "Run /hooks in Codex to enable the OwlGate hook" |
*
* @param {Guidance_Action_Hint_DisabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_action_hint_disabled = /** @type {((inputs?: Guidance_Action_Hint_DisabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Action_Hint_DisabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_action_hint_disabled(inputs)
	return __en.guidance_action_hint_disabled(inputs)
});
/**
* | output |
* | --- |
* | "Run owlgate guidance install --agent {id}" |
*
* @param {Guidance_Action_Hint_InstallInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_action_hint_install = /** @type {((inputs: Guidance_Action_Hint_InstallInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Action_Hint_InstallInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_action_hint_install(inputs)
	return __en.guidance_action_hint_install(inputs)
});
/**
* | output |
* | --- |
* | "Run /hooks in Codex to trust the OwlGate hook" |
*
* @param {Guidance_Action_Hint_Needs_TrustInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_action_hint_needs_trust = /** @type {((inputs?: Guidance_Action_Hint_Needs_TrustInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Action_Hint_Needs_TrustInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_action_hint_needs_trust(inputs)
	return __en.guidance_action_hint_needs_trust(inputs)
});
/**
* | output |
* | --- |
* | "Click \"Repair\" or run owlgate guidance install --agent {id}" |
*
* @param {Guidance_Action_Hint_PartialInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_action_hint_partial = /** @type {((inputs: Guidance_Action_Hint_PartialInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Action_Hint_PartialInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_action_hint_partial(inputs)
	return __en.guidance_action_hint_partial(inputs)
});
/**
* | output |
* | --- |
* | "Turn on \"Enable auto-guidance\" or run owlgate guidance on" |
*
* @param {Guidance_Action_Hint_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_action_hint_paused = /** @type {((inputs?: Guidance_Action_Hint_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Action_Hint_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_action_hint_paused(inputs)
	return __en.guidance_action_hint_paused(inputs)
});
/**
* | output |
* | --- |
* | "{active}/{supported} active" |
*
* @param {Guidance_Badge_Active_RatioInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_badge_active_ratio = /** @type {((inputs: Guidance_Badge_Active_RatioInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Badge_Active_RatioInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_badge_active_ratio(inputs)
	return __en.guidance_badge_active_ratio(inputs)
});
/**
* | output |
* | --- |
* | "Loading…" |
*
* @param {Guidance_Badge_LoadingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_badge_loading = /** @type {((inputs?: Guidance_Badge_LoadingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Badge_LoadingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_badge_loading(inputs)
	return __en.guidance_badge_loading(inputs)
});
/**
* | output |
* | --- |
* | "Not installed" |
*
* @param {Guidance_Badge_Not_InstalledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_badge_not_installed = /** @type {((inputs?: Guidance_Badge_Not_InstalledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Badge_Not_InstalledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_badge_not_installed(inputs)
	return __en.guidance_badge_not_installed(inputs)
});
/**
* | output |
* | --- |
* | "Off" |
*
* @param {Guidance_Badge_OffInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_badge_off = /** @type {((inputs?: Guidance_Badge_OffInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Badge_OffInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_badge_off(inputs)
	return __en.guidance_badge_off(inputs)
});
/**
* | output |
* | --- |
* | "Unavailable" |
*
* @param {Guidance_Badge_UnavailableInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_badge_unavailable = /** @type {((inputs?: Guidance_Badge_UnavailableInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Badge_UnavailableInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_badge_unavailable(inputs)
	return __en.guidance_badge_unavailable(inputs)
});
/**
* | output |
* | --- |
* | "Reminds agents to plan and review at session start without blocking actions" |
*
* @param {Guidance_Card_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_card_desc = /** @type {((inputs?: Guidance_Card_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Card_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_card_desc(inputs)
	return __en.guidance_card_desc(inputs)
});
/**
* | output |
* | --- |
* | "Agent Auto-Guidance" |
*
* @param {Guidance_Card_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_card_title = /** @type {((inputs?: Guidance_Card_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Card_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_card_title(inputs)
	return __en.guidance_card_title(inputs)
});
/**
* | output |
* | --- |
* | "Enable auto-guidance" |
*
* @param {Guidance_Enable_SwitchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_enable_switch = /** @type {((inputs?: Guidance_Enable_SwitchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Enable_SwitchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_enable_switch(inputs)
	return __en.guidance_enable_switch(inputs)
});
/**
* | output |
* | --- |
* | "Install all" |
*
* @param {Guidance_Install_AllInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_install_all = /** @type {((inputs?: Guidance_Install_AllInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Install_AllInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_install_all(inputs)
	return __en.guidance_install_all(inputs)
});
/**
* | output |
* | --- |
* | "Failed to load Agent auto-guidance status" |
*
* @param {Guidance_Load_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_load_failed = /** @type {((inputs?: Guidance_Load_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Load_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_load_failed(inputs)
	return __en.guidance_load_failed(inputs)
});
/**
* | output |
* | --- |
* | "Loading Agent auto-guidance status" |
*
* @param {Guidance_Loading_SkeletonInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_loading_skeleton = /** @type {((inputs?: Guidance_Loading_SkeletonInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Loading_SkeletonInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_loading_skeleton(inputs)
	return __en.guidance_loading_skeleton(inputs)
});
/**
* | output |
* | --- |
* | "No installed agents detected on this host." |
*
* @param {Guidance_No_AgentsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_no_agents = /** @type {((inputs?: Guidance_No_AgentsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_No_AgentsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_no_agents(inputs)
	return __en.guidance_no_agents(inputs)
});
/**
* | output |
* | --- |
* | "Auto-guidance disabled" |
*
* @param {Guidance_Off_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_off_ok = /** @type {((inputs?: Guidance_Off_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Off_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_off_ok(inputs)
	return __en.guidance_off_ok(inputs)
});
/**
* | output |
* | --- |
* | "Auto-guidance enabled" |
*
* @param {Guidance_On_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_on_ok = /** @type {((inputs?: Guidance_On_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_On_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_on_ok(inputs)
	return __en.guidance_on_ok(inputs)
});
/**
* | output |
* | --- |
* | "Active (reminds on session start, compaction, and turn start)" |
*
* @param {Guidance_Reason_ActiveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_active = /** @type {((inputs?: Guidance_Reason_ActiveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_ActiveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_active(inputs)
	return __en.guidance_reason_active(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate hook is explicitly disabled in Codex (enabled = false)" |
*
* @param {Guidance_Reason_DisabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_disabled = /** @type {((inputs?: Guidance_Reason_DisabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_DisabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_disabled(inputs)
	return __en.guidance_reason_disabled(inputs)
});
/**
* | output |
* | --- |
* | "Codex hook written; awaiting first-time trust confirmation" |
*
* @param {Guidance_Reason_Needs_TrustInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_needs_trust = /** @type {((inputs?: Guidance_Reason_Needs_TrustInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_Needs_TrustInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_needs_trust(inputs)
	return __en.guidance_reason_needs_trust(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate auto-guidance hook is not installed" |
*
* @param {Guidance_Reason_Not_InstalledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_not_installed = /** @type {((inputs?: Guidance_Reason_Not_InstalledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_Not_InstalledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_not_installed(inputs)
	return __en.guidance_reason_not_installed(inputs)
});
/**
* | output |
* | --- |
* | "Installed in {installed}/{total} config files; some copies missing" |
*
* @param {Guidance_Reason_PartialInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_partial = /** @type {((inputs: Guidance_Reason_PartialInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_PartialInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_partial(inputs)
	return __en.guidance_reason_partial(inputs)
});
/**
* | output |
* | --- |
* | "Hook installed, but global guidance switch is off" |
*
* @param {Guidance_Reason_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_paused = /** @type {((inputs?: Guidance_Reason_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_paused(inputs)
	return __en.guidance_reason_paused(inputs)
});
/**
* | output |
* | --- |
* | "Auto-guidance not supported yet (use the global owlgate skill and push guard)" |
*
* @param {Guidance_Reason_UnsupportedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_reason_unsupported = /** @type {((inputs?: Guidance_Reason_UnsupportedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Reason_UnsupportedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_reason_unsupported(inputs)
	return __en.guidance_reason_unsupported(inputs)
});
/**
* | output |
* | --- |
* | "Refresh Agent guidance status" |
*
* @param {Guidance_Refresh_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_refresh_label = /** @type {((inputs?: Guidance_Refresh_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Refresh_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_refresh_label(inputs)
	return __en.guidance_refresh_label(inputs)
});
/**
* | output |
* | --- |
* | "Remove all" |
*
* @param {Guidance_Remove_AllInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_remove_all = /** @type {((inputs?: Guidance_Remove_AllInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Remove_AllInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_remove_all(inputs)
	return __en.guidance_remove_all(inputs)
});
/**
* | output |
* | --- |
* | "Removing…" |
*
* @param {Guidance_RemovingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_removing = /** @type {((inputs?: Guidance_RemovingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_RemovingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_removing(inputs)
	return __en.guidance_removing(inputs)
});
/**
* | output |
* | --- |
* | "Installed" |
*
* @param {Guidance_State_ActiveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_active = /** @type {((inputs?: Guidance_State_ActiveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_ActiveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_active(inputs)
	return __en.guidance_state_active(inputs)
});
/**
* | output |
* | --- |
* | "Disabled" |
*
* @param {Guidance_State_Disabled_By_UserInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_disabled_by_user = /** @type {((inputs?: Guidance_State_Disabled_By_UserInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_Disabled_By_UserInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_disabled_by_user(inputs)
	return __en.guidance_state_disabled_by_user(inputs)
});
/**
* | output |
* | --- |
* | "Needs trust" |
*
* @param {Guidance_State_Needs_TrustInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_needs_trust = /** @type {((inputs?: Guidance_State_Needs_TrustInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_Needs_TrustInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_needs_trust(inputs)
	return __en.guidance_state_needs_trust(inputs)
});
/**
* | output |
* | --- |
* | "Not installed" |
*
* @param {Guidance_State_Not_InstalledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_not_installed = /** @type {((inputs?: Guidance_State_Not_InstalledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_Not_InstalledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_not_installed(inputs)
	return __en.guidance_state_not_installed(inputs)
});
/**
* | output |
* | --- |
* | "Partial" |
*
* @param {Guidance_State_PartialInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_partial = /** @type {((inputs?: Guidance_State_PartialInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_PartialInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_partial(inputs)
	return __en.guidance_state_partial(inputs)
});
/**
* | output |
* | --- |
* | "Off" |
*
* @param {Guidance_State_Paused_By_SwitchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_paused_by_switch = /** @type {((inputs?: Guidance_State_Paused_By_SwitchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_Paused_By_SwitchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_paused_by_switch(inputs)
	return __en.guidance_state_paused_by_switch(inputs)
});
/**
* | output |
* | --- |
* | "Unsupported" |
*
* @param {Guidance_State_UnsupportedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_state_unsupported = /** @type {((inputs?: Guidance_State_UnsupportedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_State_UnsupportedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_state_unsupported(inputs)
	return __en.guidance_state_unsupported(inputs)
});
/**
* | output |
* | --- |
* | "Failed to update Agent auto-guidance" |
*
* @param {Guidance_Update_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_update_failed = /** @type {((inputs?: Guidance_Update_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_Update_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_update_failed(inputs)
	return __en.guidance_update_failed(inputs)
});
/**
* | output |
* | --- |
* | "Agent auto-guidance updated" |
*
* @param {Guidance_UpdatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const guidance_updated = /** @type {((inputs?: Guidance_UpdatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Guidance_UpdatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.guidance_updated(inputs)
	return __en.guidance_updated(inputs)
});
/**
* | output |
* | --- |
* | "{label} (offline)" |
*
* @param {Header_Host_OfflineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_host_offline = /** @type {((inputs: Header_Host_OfflineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Host_OfflineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_host_offline(inputs)
	return __en.header_host_offline(inputs)
});
/**
* | output |
* | --- |
* | "Host" |
*
* @param {Header_Host_Select_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_host_select_label = /** @type {((inputs?: Header_Host_Select_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Host_Select_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_host_select_label(inputs)
	return __en.header_host_select_label(inputs)
});
/**
* | output |
* | --- |
* | "Refresh current host status" |
*
* @param {Header_Refresh_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_refresh_tip = /** @type {((inputs?: Header_Refresh_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Refresh_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_refresh_tip(inputs)
	return __en.header_refresh_tip(inputs)
});
/**
* | output |
* | --- |
* | "Back to timeline" |
*
* @param {Header_Settings_Back_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_settings_back_tip = /** @type {((inputs?: Header_Settings_Back_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Settings_Back_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_settings_back_tip(inputs)
	return __en.header_settings_back_tip(inputs)
});
/**
* | output |
* | --- |
* | "Open settings" |
*
* @param {Header_Settings_Open_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_settings_open_tip = /** @type {((inputs?: Header_Settings_Open_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Settings_Open_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_settings_open_tip(inputs)
	return __en.header_settings_open_tip(inputs)
});
/**
* | output |
* | --- |
* | "Active" |
*
* @param {Header_Status_ActiveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_active = /** @type {((inputs?: Header_Status_ActiveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_ActiveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_active(inputs)
	return __en.header_status_active(inputs)
});
/**
* | output |
* | --- |
* | "Connecting" |
*
* @param {Header_Status_ConnectingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_connecting = /** @type {((inputs?: Header_Status_ConnectingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_ConnectingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_connecting(inputs)
	return __en.header_status_connecting(inputs)
});
/**
* | output |
* | --- |
* | "Delegated" |
*
* @param {Header_Status_DelegatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_delegated = /** @type {((inputs?: Header_Status_DelegatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_DelegatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_delegated(inputs)
	return __en.header_status_delegated(inputs)
});
/**
* | output |
* | --- |
* | "Auto {rem}" |
*
* @param {Header_Status_Delegated_RemInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_delegated_rem = /** @type {((inputs: Header_Status_Delegated_RemInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_Delegated_RemInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_delegated_rem(inputs)
	return __en.header_status_delegated_rem(inputs)
});
/**
* | output |
* | --- |
* | "Disconnected" |
*
* @param {Header_Status_DisconnectedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_disconnected = /** @type {((inputs?: Header_Status_DisconnectedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_DisconnectedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_disconnected(inputs)
	return __en.header_status_disconnected(inputs)
});
/**
* | output |
* | --- |
* | "Offline" |
*
* @param {Header_Status_OfflineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_offline = /** @type {((inputs?: Header_Status_OfflineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_OfflineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_offline(inputs)
	return __en.header_status_offline(inputs)
});
/**
* | output |
* | --- |
* | "Paused" |
*
* @param {Header_Status_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const header_status_paused = /** @type {((inputs?: Header_Status_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Header_Status_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.header_status_paused(inputs)
	return __en.header_status_paused(inputs)
});
/**
* | output |
* | --- |
* | "Auto (Follow Orca)" |
*
* @param {Lang_AutoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const lang_auto = /** @type {((inputs?: Lang_AutoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Lang_AutoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.lang_auto(inputs)
	return __en.lang_auto(inputs)
});
/**
* | output |
* | --- |
* | "English" |
*
* @param {Lang_EnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const lang_en = /** @type {((inputs?: Lang_EnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Lang_EnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.lang_en(inputs)
	return __en.lang_en(inputs)
});
/**
* | output |
* | --- |
* | "Language" |
*
* @param {Lang_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const lang_label = /** @type {((inputs?: Lang_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Lang_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.lang_label(inputs)
	return __en.lang_label(inputs)
});
/**
* | output |
* | --- |
* | "简体中文" |
*
* @param {Lang_Zh_CnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const lang_zh_cn = /** @type {((inputs?: Lang_Zh_CnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Lang_Zh_CnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.lang_zh_cn(inputs)
	return __en.lang_zh_cn(inputs)
});
/**
* | output |
* | --- |
* | "Worktree status badge disabled" |
*
* @param {Notice_Badge_DisabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_badge_disabled = /** @type {((inputs?: Notice_Badge_DisabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Badge_DisabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_badge_disabled(inputs)
	return __en.notice_badge_disabled(inputs)
});
/**
* | output |
* | --- |
* | "Worktree status badge enabled" |
*
* @param {Notice_Badge_EnabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_badge_enabled = /** @type {((inputs?: Notice_Badge_EnabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Badge_EnabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_badge_enabled(inputs)
	return __en.notice_badge_enabled(inputs)
});
/**
* | output |
* | --- |
* | "Failed to update worktree status badge" |
*
* @param {Notice_Badge_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_badge_failed = /** @type {((inputs?: Notice_Badge_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Badge_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_badge_failed(inputs)
	return __en.notice_badge_failed(inputs)
});
/**
* | output |
* | --- |
* | "Worktree status badge style updated" |
*
* @param {Notice_Badge_Style_UpdatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_badge_style_updated = /** @type {((inputs?: Notice_Badge_Style_UpdatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Badge_Style_UpdatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_badge_style_updated(inputs)
	return __en.notice_badge_style_updated(inputs)
});
/**
* | output |
* | --- |
* | "Install CLI" |
*
* @param {Notice_Cli_Install_BtnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_cli_install_btn = /** @type {((inputs?: Notice_Cli_Install_BtnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Cli_Install_BtnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_cli_install_btn(inputs)
	return __en.notice_cli_install_btn(inputs)
});
/**
* | output |
* | --- |
* | "Install CLI to view history and save policy on this host." |
*
* @param {Notice_Cli_Missing_TextInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_cli_missing_text = /** @type {((inputs?: Notice_Cli_Missing_TextInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Cli_Missing_TextInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_cli_missing_text(inputs)
	return __en.notice_cli_missing_text(inputs)
});
/**
* | output |
* | --- |
* | "owlgate CLI not installed on {host}" |
*
* @param {Notice_Cli_Missing_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_cli_missing_title = /** @type {((inputs: Notice_Cli_Missing_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Cli_Missing_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_cli_missing_title(inputs)
	return __en.notice_cli_missing_title(inputs)
});
/**
* | output |
* | --- |
* | "CLI upgrade needed on {host}" |
*
* @param {Notice_Cli_Outdated_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_cli_outdated_title = /** @type {((inputs: Notice_Cli_Outdated_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Cli_Outdated_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_cli_outdated_title(inputs)
	return __en.notice_cli_outdated_title(inputs)
});
/**
* | output |
* | --- |
* | "CLI reinstalled" |
*
* @param {Notice_Cli_ReinstalledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_cli_reinstalled = /** @type {((inputs?: Notice_Cli_ReinstalledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Cli_ReinstalledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_cli_reinstalled(inputs)
	return __en.notice_cli_reinstalled(inputs)
});
/**
* | output |
* | --- |
* | "CLI updated" |
*
* @param {Notice_Cli_UpdatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_cli_updated = /** @type {((inputs?: Notice_Cli_UpdatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Cli_UpdatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_cli_updated(inputs)
	return __en.notice_cli_updated(inputs)
});
/**
* | output |
* | --- |
* | "Overwrite with mine" |
*
* @param {Notice_Conflict_OverwriteInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_conflict_overwrite = /** @type {((inputs?: Notice_Conflict_OverwriteInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Conflict_OverwriteInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_conflict_overwrite(inputs)
	return __en.notice_conflict_overwrite(inputs)
});
/**
* | output |
* | --- |
* | "File changed externally; reloaded latest" |
*
* @param {Notice_Conflict_ReloadedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_conflict_reloaded = /** @type {((inputs?: Notice_Conflict_ReloadedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Conflict_ReloadedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_conflict_reloaded(inputs)
	return __en.notice_conflict_reloaded(inputs)
});
/**
* | output |
* | --- |
* | "Configuration already matches latest" |
*
* @param {Notice_Conflict_Up_To_DateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_conflict_up_to_date = /** @type {((inputs?: Notice_Conflict_Up_To_DateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Conflict_Up_To_DateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_conflict_up_to_date(inputs)
	return __en.notice_conflict_up_to_date(inputs)
});
/**
* | output |
* | --- |
* | "Copy failed: {detail}" |
*
* @param {Notice_Copy_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_copy_failed = /** @type {((inputs: Notice_Copy_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Copy_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_copy_failed(inputs)
	return __en.notice_copy_failed(inputs)
});
/**
* | output |
* | --- |
* | "Copy failed: no clipboard utility available in this environment." |
*
* @param {Notice_Copy_No_ClipboardInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_copy_no_clipboard = /** @type {((inputs?: Notice_Copy_No_ClipboardInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Copy_No_ClipboardInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_copy_no_clipboard(inputs)
	return __en.notice_copy_no_clipboard(inputs)
});
/**
* | output |
* | --- |
* | "Connection issue on {host}" |
*
* @param {Notice_Host_Conn_Error_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_host_conn_error_title = /** @type {((inputs: Notice_Host_Conn_Error_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Host_Conn_Error_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_host_conn_error_title(inputs)
	return __en.notice_host_conn_error_title(inputs)
});
/**
* | output |
* | --- |
* | "Unsaved edits in Settings; paused auto host switch. Save or discard first." |
*
* @param {Notice_Host_Switch_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_host_switch_paused = /** @type {((inputs?: Notice_Host_Switch_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Host_Switch_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_host_switch_paused(inputs)
	return __en.notice_host_switch_paused(inputs)
});
/**
* | output |
* | --- |
* | "Failed to jump to session" |
*
* @param {Notice_Jump_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_jump_failed = /** @type {((inputs?: Notice_Jump_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Jump_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_jump_failed(inputs)
	return __en.notice_jump_failed(inputs)
});
/**
* | output |
* | --- |
* | "Failed to load OwlGate status" |
*
* @param {Notice_Load_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_load_failed = /** @type {((inputs?: Notice_Load_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Load_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_load_failed(inputs)
	return __en.notice_load_failed(inputs)
});
/**
* | output |
* | --- |
* | "Failed to load model catalog" |
*
* @param {Notice_Models_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_models_failed = /** @type {((inputs?: Notice_Models_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Models_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_models_failed(inputs)
	return __en.notice_models_failed(inputs)
});
/**
* | output |
* | --- |
* | "Failed to open file" |
*
* @param {Notice_Open_File_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_open_file_failed = /** @type {((inputs?: Notice_Open_File_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Open_File_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_open_file_failed(inputs)
	return __en.notice_open_file_failed(inputs)
});
/**
* | output |
* | --- |
* | "Some config edits failed ({detail}); unsaved edits kept in draft" |
*
* @param {Notice_Partial_Save_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_partial_save_failed = /** @type {((inputs: Notice_Partial_Save_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Partial_Save_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_partial_save_failed(inputs)
	return __en.notice_partial_save_failed(inputs)
});
/**
* | output |
* | --- |
* | "Failed to toggle pause state" |
*
* @param {Notice_Pause_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_pause_failed = /** @type {((inputs?: Notice_Pause_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Pause_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_pause_failed(inputs)
	return __en.notice_pause_failed(inputs)
});
/**
* | output |
* | --- |
* | "Dispatch resumed" |
*
* @param {Notice_Paused_OffInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_paused_off = /** @type {((inputs?: Notice_Paused_OffInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Paused_OffInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_paused_off(inputs)
	return __en.notice_paused_off(inputs)
});
/**
* | output |
* | --- |
* | "Dispatch paused" |
*
* @param {Notice_Paused_OnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_paused_on = /** @type {((inputs?: Notice_Paused_OnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Paused_OnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_paused_on(inputs)
	return __en.notice_paused_on(inputs)
});
/**
* | output |
* | --- |
* | "Policy config error" |
*
* @param {Notice_Policy_Error_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_policy_error_title = /** @type {((inputs?: Notice_Policy_Error_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Policy_Error_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_policy_error_title(inputs)
	return __en.notice_policy_error_title(inputs)
});
/**
* | output |
* | --- |
* | "Configuration saved" |
*
* @param {Notice_SavedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_saved = /** @type {((inputs?: Notice_SavedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_SavedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_saved(inputs)
	return __en.notice_saved(inputs)
});
/**
* | output |
* | --- |
* | "Configuration overwritten and saved" |
*
* @param {Notice_Saved_OverwriteInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_saved_overwrite = /** @type {((inputs?: Notice_Saved_OverwriteInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Saved_OverwriteInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_saved_overwrite(inputs)
	return __en.notice_saved_overwrite(inputs)
});
/**
* | output |
* | --- |
* | "Not connected for over 1 minute since {clock}" |
*
* @param {Notice_Stale_Lead_NeverInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_stale_lead_never = /** @type {((inputs: Notice_Stale_Lead_NeverInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Stale_Lead_NeverInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_stale_lead_never(inputs)
	return __en.notice_stale_lead_never(inputs)
});
/**
* | output |
* | --- |
* | "Data unchanged for over 1 minute since {clock}" |
*
* @param {Notice_Stale_Lead_PriorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_stale_lead_prior = /** @type {((inputs: Notice_Stale_Lead_PriorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Stale_Lead_PriorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_stale_lead_prior(inputs)
	return __en.notice_stale_lead_prior(inputs)
});
/**
* | output |
* | --- |
* | "{lead}; reconnecting to {host}…" |
*
* @param {Notice_Stale_ReconnectingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_stale_reconnecting = /** @type {((inputs: Notice_Stale_ReconnectingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Stale_ReconnectingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_stale_reconnecting(inputs)
	return __en.notice_stale_reconnecting(inputs)
});
/**
* | output |
* | --- |
* | "Not updated · never connected" |
*
* @param {Notice_Stale_Title_NeverInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_stale_title_never = /** @type {((inputs?: Notice_Stale_Title_NeverInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Stale_Title_NeverInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_stale_title_never(inputs)
	return __en.notice_stale_title_never(inputs)
});
/**
* | output |
* | --- |
* | "Stale · last OK {clock}" |
*
* @param {Notice_Stale_Title_PriorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_stale_title_prior = /** @type {((inputs: Notice_Stale_Title_PriorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Stale_Title_PriorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_stale_title_prior(inputs)
	return __en.notice_stale_title_prior(inputs)
});
/**
* | output |
* | --- |
* | "{lead}: {err}" |
*
* @param {Notice_Stale_With_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_stale_with_err = /** @type {((inputs: Notice_Stale_With_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Stale_With_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_stale_with_err(inputs)
	return __en.notice_stale_with_err(inputs)
});
/**
* | output |
* | --- |
* | "Update check complete" |
*
* @param {Notice_Update_Check_DoneInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_update_check_done = /** @type {((inputs?: Notice_Update_Check_DoneInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Update_Check_DoneInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_update_check_done(inputs)
	return __en.notice_update_check_done(inputs)
});
/**
* | output |
* | --- |
* | "Update check failed" |
*
* @param {Notice_Update_Check_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const notice_update_check_failed = /** @type {((inputs?: Notice_Update_Check_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Notice_Update_Check_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.notice_update_check_failed(inputs)
	return __en.notice_update_check_failed(inputs)
});
/**
* | output |
* | --- |
* | "Deep · {effort}" |
*
* @param {Policy_Action_Deep_EffortInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_deep_effort = /** @type {((inputs: Policy_Action_Deep_EffortInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_Deep_EffortInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_deep_effort(inputs)
	return __en.policy_action_deep_effort(inputs)
});
/**
* | output |
* | --- |
* | "Fast · {effort}" |
*
* @param {Policy_Action_Fast_EffortInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_fast_effort = /** @type {((inputs: Policy_Action_Fast_EffortInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_Fast_EffortInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_fast_effort(inputs)
	return __en.policy_action_fast_effort(inputs)
});
/**
* | output |
* | --- |
* | "Human" |
*
* @param {Policy_Action_HumanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_human = /** @type {((inputs?: Policy_Action_HumanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_HumanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_human(inputs)
	return __en.policy_action_human(inputs)
});
/**
* | output |
* | --- |
* | "No model" |
*
* @param {Policy_Action_No_ModelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_no_model = /** @type {((inputs?: Policy_Action_No_ModelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_No_ModelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_no_model(inputs)
	return __en.policy_action_no_model(inputs)
});
/**
* | output |
* | --- |
* | "Skip review" |
*
* @param {Policy_Action_SkipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_skip = /** @type {((inputs?: Policy_Action_SkipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_SkipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_skip(inputs)
	return __en.policy_action_skip(inputs)
});
/**
* | output |
* | --- |
* | "Review" |
*
* @param {Policy_Action_StandardInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_standard = /** @type {((inputs?: Policy_Action_StandardInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_StandardInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_standard(inputs)
	return __en.policy_action_standard(inputs)
});
/**
* | output |
* | --- |
* | "Review · {effort}" |
*
* @param {Policy_Action_Standard_EffortInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_action_standard_effort = /** @type {((inputs: Policy_Action_Standard_EffortInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Action_Standard_EffortInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_action_standard_effort(inputs)
	return __en.policy_action_standard_effort(inputs)
});
/**
* | output |
* | --- |
* | "&" |
*
* @param {Policy_Cond_AndInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_and = /** @type {((inputs?: Policy_Cond_AndInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_AndInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_and(inputs)
	return __en.policy_cond_and(inputs)
});
/**
* | output |
* | --- |
* | "Custom condition" |
*
* @param {Policy_Cond_CustomInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_custom = /** @type {((inputs?: Policy_Cond_CustomInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_CustomInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_custom(inputs)
	return __en.policy_cond_custom(inputs)
});
/**
* | output |
* | --- |
* | "All other code changes (default)" |
*
* @param {Policy_Cond_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_default = /** @type {((inputs?: Policy_Cond_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_default(inputs)
	return __en.policy_cond_default(inputs)
});
/**
* | output |
* | --- |
* | "Docs or changesets only" |
*
* @param {Policy_Cond_Docs_OnlyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_docs_only = /** @type {((inputs?: Policy_Cond_Docs_OnlyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Docs_OnlyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_docs_only(inputs)
	return __en.policy_cond_docs_only(inputs)
});
/**
* | output |
* | --- |
* | "Arbitration" |
*
* @param {Policy_Cond_Event_ArbitrateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_event_arbitrate = /** @type {((inputs?: Policy_Cond_Event_ArbitrateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Event_ArbitrateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_event_arbitrate(inputs)
	return __en.policy_cond_event_arbitrate(inputs)
});
/**
* | output |
* | --- |
* | "Decision" |
*
* @param {Policy_Cond_Event_DecideInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_event_decide = /** @type {((inputs?: Policy_Cond_Event_DecideInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Event_DecideInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_event_decide(inputs)
	return __en.policy_cond_event_decide(inputs)
});
/**
* | output |
* | --- |
* | "Event: {event}" |
*
* @param {Policy_Cond_Event_OtherInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_event_other = /** @type {((inputs: Policy_Cond_Event_OtherInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Event_OtherInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_event_other(inputs)
	return __en.policy_cond_event_other(inputs)
});
/**
* | output |
* | --- |
* | "Plan review" |
*
* @param {Policy_Cond_Event_PlanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_event_plan = /** @type {((inputs?: Policy_Cond_Event_PlanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Event_PlanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_event_plan(inputs)
	return __en.policy_cond_event_plan(inputs)
});
/**
* | output |
* | --- |
* | "Code review" |
*
* @param {Policy_Cond_Event_ReviewInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_event_review = /** @type {((inputs?: Policy_Cond_Event_ReviewInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Event_ReviewInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_event_review(inputs)
	return __en.policy_cond_event_review(inputs)
});
/**
* | output |
* | --- |
* | "Touches critical paths" |
*
* @param {Policy_Cond_Key_PathsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_key_paths = /** @type {((inputs?: Policy_Cond_Key_PathsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Key_PathsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_key_paths(inputs)
	return __en.policy_cond_key_paths(inputs)
});
/**
* | output |
* | --- |
* | "equals" |
*
* @param {Policy_Cond_Lines_EqInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_eq = /** @type {((inputs?: Policy_Cond_Lines_EqInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_EqInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_eq(inputs)
	return __en.policy_cond_lines_eq(inputs)
});
/**
* | output |
* | --- |
* | ">" |
*
* @param {Policy_Cond_Lines_GtInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_gt = /** @type {((inputs?: Policy_Cond_Lines_GtInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_GtInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_gt(inputs)
	return __en.policy_cond_lines_gt(inputs)
});
/**
* | output |
* | --- |
* | ">=" |
*
* @param {Policy_Cond_Lines_GteInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_gte = /** @type {((inputs?: Policy_Cond_Lines_GteInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_GteInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_gte(inputs)
	return __en.policy_cond_lines_gte(inputs)
});
/**
* | output |
* | --- |
* | "<" |
*
* @param {Policy_Cond_Lines_LtInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_lt = /** @type {((inputs?: Policy_Cond_Lines_LtInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_LtInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_lt(inputs)
	return __en.policy_cond_lines_lt(inputs)
});
/**
* | output |
* | --- |
* | "<=" |
*
* @param {Policy_Cond_Lines_LteInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_lte = /** @type {((inputs?: Policy_Cond_Lines_LteInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_LteInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_lte(inputs)
	return __en.policy_cond_lines_lte(inputs)
});
/**
* | output |
* | --- |
* | "Changed lines {expr}" |
*
* @param {Policy_Cond_Lines_OtherInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_other = /** @type {((inputs: Policy_Cond_Lines_OtherInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_OtherInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_other(inputs)
	return __en.policy_cond_lines_other(inputs)
});
/**
* | output |
* | --- |
* | "Diff {op} {count} lines" |
*
* @param {Policy_Cond_Lines_SpecInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_lines_spec = /** @type {((inputs: Policy_Cond_Lines_SpecInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Lines_SpecInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_lines_spec(inputs)
	return __en.policy_cond_lines_spec(inputs)
});
/**
* | output |
* | --- |
* | "Model: {model}" |
*
* @param {Policy_Cond_Model_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_model_hint = /** @type {((inputs: Policy_Cond_Model_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Model_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_model_hint(inputs)
	return __en.policy_cond_model_hint(inputs)
});
/**
* | output |
* | --- |
* | "Specified paths only" |
*
* @param {Policy_Cond_Paths_OnlyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_paths_only = /** @type {((inputs?: Policy_Cond_Paths_OnlyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Paths_OnlyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_paths_only(inputs)
	return __en.policy_cond_paths_only(inputs)
});
/**
* | output |
* | --- |
* | "Low-risk change (L0)" |
*
* @param {Policy_Cond_Risk_L0Inputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_risk_l0 = /** @type {((inputs?: Policy_Cond_Risk_L0Inputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Risk_L0Inputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_risk_l0(inputs)
	return __en.policy_cond_risk_l0(inputs)
});
/**
* | output |
* | --- |
* | "Medium-risk change (L1)" |
*
* @param {Policy_Cond_Risk_L1Inputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_risk_l1 = /** @type {((inputs?: Policy_Cond_Risk_L1Inputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Risk_L1Inputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_risk_l1(inputs)
	return __en.policy_cond_risk_l1(inputs)
});
/**
* | output |
* | --- |
* | "High-risk change (L2 red line)" |
*
* @param {Policy_Cond_Risk_L2Inputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_risk_l2 = /** @type {((inputs?: Policy_Cond_Risk_L2Inputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Risk_L2Inputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_risk_l2(inputs)
	return __en.policy_cond_risk_l2(inputs)
});
/**
* | output |
* | --- |
* | "Risk level {risk}" |
*
* @param {Policy_Cond_Risk_OtherInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_cond_risk_other = /** @type {((inputs: Policy_Cond_Risk_OtherInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Cond_Risk_OtherInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_cond_risk_other(inputs)
	return __en.policy_cond_risk_other(inputs)
});
/**
* | output |
* | --- |
* | "Max rounds cannot be less than auto-arbitrate rounds" |
*
* @param {Policy_Err_Max_Lt_ArbInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_err_max_lt_arb = /** @type {((inputs?: Policy_Err_Max_Lt_ArbInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Err_Max_Lt_ArbInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_err_max_lt_arb(inputs)
	return __en.policy_err_max_lt_arb(inputs)
});
/**
* | output |
* | --- |
* | "Every Oracle candidate needs a model" |
*
* @param {Policy_Err_Oracle_ModelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_err_oracle_model = /** @type {((inputs?: Policy_Err_Oracle_ModelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Err_Oracle_ModelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_err_oracle_model(inputs)
	return __en.policy_err_oracle_model(inputs)
});
/**
* | output |
* | --- |
* | "Rounds and token thresholds must be positive integers" |
*
* @param {Policy_Err_Positive_IntInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_err_positive_int = /** @type {((inputs?: Policy_Err_Positive_IntInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Err_Positive_IntInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_err_positive_int(inputs)
	return __en.policy_err_positive_int(inputs)
});
/**
* | output |
* | --- |
* | "Every Reviewer candidate needs a model" |
*
* @param {Policy_Err_Reviewer_ModelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_err_reviewer_model = /** @type {((inputs?: Policy_Err_Reviewer_ModelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Err_Reviewer_ModelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_err_reviewer_model(inputs)
	return __en.policy_err_reviewer_model(inputs)
});
/**
* | output |
* | --- |
* | "Any family" |
*
* @param {Policy_Family_AnyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_family_any = /** @type {((inputs?: Policy_Family_AnyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Family_AnyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_family_any(inputs)
	return __en.policy_family_any(inputs)
});
/**
* | output |
* | --- |
* | "Prefer cross" |
*
* @param {Policy_Family_PreferInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_family_prefer = /** @type {((inputs?: Policy_Family_PreferInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Family_PreferInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_family_prefer(inputs)
	return __en.policy_family_prefer(inputs)
});
/**
* | output |
* | --- |
* | "Require cross" |
*
* @param {Policy_Family_RequireInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_family_require = /** @type {((inputs?: Policy_Family_RequireInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Family_RequireInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_family_require(inputs)
	return __en.policy_family_require(inputs)
});
/**
* | output |
* | --- |
* | "Latest" |
*
* @param {Policy_Kind_AliasInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_kind_alias = /** @type {((inputs?: Policy_Kind_AliasInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Kind_AliasInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_kind_alias(inputs)
	return __en.policy_kind_alias(inputs)
});
/**
* | output |
* | --- |
* | "Router" |
*
* @param {Policy_Kind_GroupInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const policy_kind_group = /** @type {((inputs?: Policy_Kind_GroupInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Policy_Kind_GroupInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.policy_kind_group(inputs)
	return __en.policy_kind_group(inputs)
});
/**
* | output |
* | --- |
* | "{window} {pct}%, skip preferred" |
*
* @param {Quota_Degraded_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_degraded_hint = /** @type {((inputs: Quota_Degraded_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Degraded_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_degraded_hint(inputs)
	return __en.quota_degraded_hint(inputs)
});
/**
* | output |
* | --- |
* | "Quota exhausted" |
*
* @param {Quota_Exhausted_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_exhausted_hint = /** @type {((inputs?: Quota_Exhausted_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Exhausted_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_exhausted_hint(inputs)
	return __en.quota_exhausted_hint(inputs)
});
/**
* | output |
* | --- |
* | "5h left {pct}%{tag}" |
*
* @param {Quota_Line_5hInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_line_5h = /** @type {((inputs: Quota_Line_5hInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Line_5hInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_line_5h(inputs)
	return __en.quota_line_5h(inputs)
});
/**
* | output |
* | --- |
* | "Monthly left {pct}%{tag}" |
*
* @param {Quota_Line_MonthlyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_line_monthly = /** @type {((inputs: Quota_Line_MonthlyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Line_MonthlyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_line_monthly(inputs)
	return __en.quota_line_monthly(inputs)
});
/**
* | output |
* | --- |
* | "Weekly left {pct}%{tag}" |
*
* @param {Quota_Line_WeeklyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_line_weekly = /** @type {((inputs: Quota_Line_WeeklyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Line_WeeklyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_line_weekly(inputs)
	return __en.quota_line_weekly(inputs)
});
/**
* | output |
* | --- |
* | "No quota data (pass by default)" |
*
* @param {Quota_No_DataInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_no_data = /** @type {((inputs?: Quota_No_DataInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_No_DataInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_no_data(inputs)
	return __en.quota_no_data(inputs)
});
/**
* | output |
* | --- |
* | "{prefix} < {pct}%" |
*
* @param {Quota_Opt_BelowInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_opt_below = /** @type {((inputs: Quota_Opt_BelowInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Opt_BelowInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_opt_below(inputs)
	return __en.quota_opt_below(inputs)
});
/**
* | output |
* | --- |
* | "{prefix} unlimited" |
*
* @param {Quota_Opt_UnlimitedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_opt_unlimited = /** @type {((inputs: Quota_Opt_UnlimitedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Opt_UnlimitedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_opt_unlimited(inputs)
	return __en.quota_opt_unlimited(inputs)
});
/**
* | output |
* | --- |
* | "5h" |
*
* @param {Quota_Prefix_5hInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_prefix_5h = /** @type {((inputs?: Quota_Prefix_5hInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Prefix_5hInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_prefix_5h(inputs)
	return __en.quota_prefix_5h(inputs)
});
/**
* | output |
* | --- |
* | "Weekly" |
*
* @param {Quota_Prefix_WeeklyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_prefix_weekly = /** @type {((inputs?: Quota_Prefix_WeeklyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Prefix_WeeklyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_prefix_weekly(inputs)
	return __en.quota_prefix_weekly(inputs)
});
/**
* | output |
* | --- |
* | "Refresh quotas" |
*
* @param {Quota_Refresh_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_refresh_label = /** @type {((inputs?: Quota_Refresh_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Refresh_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_refresh_label(inputs)
	return __en.quota_refresh_label(inputs)
});
/**
* | output |
* | --- |
* | "Re-read remaining quotas per Agent" |
*
* @param {Quota_Refresh_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_refresh_tip = /** @type {((inputs?: Quota_Refresh_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Refresh_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_refresh_tip(inputs)
	return __en.quota_refresh_tip(inputs)
});
/**
* | output |
* | --- |
* | "Skip an Agent when any window drops below its threshold" |
*
* @param {Quota_Section_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_section_desc = /** @type {((inputs?: Quota_Section_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Section_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_section_desc(inputs)
	return __en.quota_section_desc(inputs)
});
/**
* | output |
* | --- |
* | "Quota Floor" |
*
* @param {Quota_Section_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_section_title = /** @type {((inputs?: Quota_Section_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Section_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_section_title(inputs)
	return __en.quota_section_title(inputs)
});
/**
* | output |
* | --- |
* | "{agent} 5h quota threshold" |
*
* @param {Quota_Select_5h_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_select_5h_aria = /** @type {((inputs: Quota_Select_5h_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Select_5h_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_select_5h_aria(inputs)
	return __en.quota_select_5h_aria(inputs)
});
/**
* | output |
* | --- |
* | "{agent} weekly quota threshold" |
*
* @param {Quota_Select_Weekly_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_select_weekly_aria = /** @type {((inputs: Quota_Select_Weekly_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Select_Weekly_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_select_weekly_aria(inputs)
	return __en.quota_select_weekly_aria(inputs)
});
/**
* | output |
* | --- |
* | "5h left" |
*
* @param {Quota_Short_5hInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_short_5h = /** @type {((inputs?: Quota_Short_5hInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Short_5hInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_short_5h(inputs)
	return __en.quota_short_5h(inputs)
});
/**
* | output |
* | --- |
* | "Weekly left" |
*
* @param {Quota_Short_WeeklyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_short_weekly = /** @type {((inputs?: Quota_Short_WeeklyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Short_WeeklyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_short_weekly(inputs)
	return __en.quota_short_weekly(inputs)
});
/**
* | output |
* | --- |
* | "Loading {agent} quota" |
*
* @param {Quota_Skeleton_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_skeleton_label = /** @type {((inputs: Quota_Skeleton_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Skeleton_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_skeleton_label(inputs)
	return __en.quota_skeleton_label(inputs)
});
/**
* | output |
* | --- |
* | "Login token expired — run once to refresh" |
*
* @param {Quota_Stale_TokenInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_stale_token = /** @type {((inputs?: Quota_Stale_TokenInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Stale_TokenInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_stale_token(inputs)
	return __en.quota_stale_token(inputs)
});
/**
* | output |
* | --- |
* | "{count} agents configured" |
*
* @param {Quota_Summary_ManyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_summary_many = /** @type {((inputs: Quota_Summary_ManyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Summary_ManyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_summary_many(inputs)
	return __en.quota_summary_many(inputs)
});
/**
* | output |
* | --- |
* | "Unlimited" |
*
* @param {Quota_Summary_UnlimitedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_summary_unlimited = /** @type {((inputs?: Quota_Summary_UnlimitedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Summary_UnlimitedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_summary_unlimited(inputs)
	return __en.quota_summary_unlimited(inputs)
});
/**
* | output |
* | --- |
* | "wk<{pct}%" |
*
* @param {Quota_Summary_Weekly_ShortInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_summary_weekly_short = /** @type {((inputs: Quota_Summary_Weekly_ShortInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Summary_Weekly_ShortInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_summary_weekly_short(inputs)
	return __en.quota_summary_weekly_short(inputs)
});
/**
* | output |
* | --- |
* | "(low)" |
*
* @param {Quota_Tag_BelowInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_tag_below = /** @type {((inputs?: Quota_Tag_BelowInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Tag_BelowInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_tag_below(inputs)
	return __en.quota_tag_below(inputs)
});
/**
* | output |
* | --- |
* | "(exhausted)" |
*
* @param {Quota_Tag_ExhaustedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_tag_exhausted = /** @type {((inputs?: Quota_Tag_ExhaustedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_Tag_ExhaustedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_tag_exhausted(inputs)
	return __en.quota_tag_exhausted(inputs)
});
/**
* | output |
* | --- |
* | "Quota unavailable" |
*
* @param {Quota_UnavailableInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const quota_unavailable = /** @type {((inputs?: Quota_UnavailableInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Quota_UnavailableInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.quota_unavailable(inputs)
	return __en.quota_unavailable(inputs)
});
/**
* | output |
* | --- |
* | "Always on" |
*
* @param {Rubrics_Baseline_AlwaysInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_baseline_always = /** @type {((inputs?: Rubrics_Baseline_AlwaysInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Baseline_AlwaysInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_baseline_always(inputs)
	return __en.rubrics_baseline_always(inputs)
});
/**
* | output |
* | --- |
* | "Core baseline · Read-only gate & noise filter" |
*
* @param {Rubrics_Baseline_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_baseline_title = /** @type {((inputs?: Rubrics_Baseline_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Baseline_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_baseline_title(inputs)
	return __en.rubrics_baseline_title(inputs)
});
/**
* | output |
* | --- |
* | "Verify intent, prefer reversible options, and test rollback first" |
*
* @param {Rubrics_Builtin_Decide_Premortem_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_decide_premortem_desc = /** @type {((inputs?: Rubrics_Builtin_Decide_Premortem_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_Decide_Premortem_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_decide_premortem_desc(inputs)
	return __en.rubrics_builtin_decide_premortem_desc(inputs)
});
/**
* | output |
* | --- |
* | "Ensure decisions roll back" |
*
* @param {Rubrics_Builtin_Decide_Premortem_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_decide_premortem_title = /** @type {((inputs?: Rubrics_Builtin_Decide_Premortem_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_Decide_Premortem_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_decide_premortem_title(inputs)
	return __en.rubrics_builtin_decide_premortem_title(inputs)
});
/**
* | output |
* | --- |
* | "Flag dead code, extra abstractions, and duplicate helpers" |
*
* @param {Rubrics_Builtin_Lean_Diff_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_lean_diff_desc = /** @type {((inputs?: Rubrics_Builtin_Lean_Diff_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_Lean_Diff_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_lean_diff_desc(inputs)
	return __en.rubrics_builtin_lean_diff_desc(inputs)
});
/**
* | output |
* | --- |
* | "Avoid over-engineering" |
*
* @param {Rubrics_Builtin_Lean_Diff_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_lean_diff_title = /** @type {((inputs?: Rubrics_Builtin_Lean_Diff_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_Lean_Diff_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_lean_diff_title(inputs)
	return __en.rubrics_builtin_lean_diff_title(inputs)
});
/**
* | output |
* | --- |
* | "Flag redundant, obsolete, or workaround comments in new code" |
*
* @param {Rubrics_Builtin_New_Comments_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_new_comments_desc = /** @type {((inputs?: Rubrics_Builtin_New_Comments_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_New_Comments_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_new_comments_desc(inputs)
	return __en.rubrics_builtin_new_comments_desc(inputs)
});
/**
* | output |
* | --- |
* | "Trim noisy comments" |
*
* @param {Rubrics_Builtin_New_Comments_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_new_comments_title = /** @type {((inputs?: Rubrics_Builtin_New_Comments_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_New_Comments_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_new_comments_title(inputs)
	return __en.rubrics_builtin_new_comments_title(inputs)
});
/**
* | output |
* | --- |
* | "Require minimal scope, real file citations, and concrete checks" |
*
* @param {Rubrics_Builtin_Plan_Sharpen_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_plan_sharpen_desc = /** @type {((inputs?: Rubrics_Builtin_Plan_Sharpen_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_Plan_Sharpen_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_plan_sharpen_desc(inputs)
	return __en.rubrics_builtin_plan_sharpen_desc(inputs)
});
/**
* | output |
* | --- |
* | "Keep plans lean & testable" |
*
* @param {Rubrics_Builtin_Plan_Sharpen_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_builtin_plan_sharpen_title = /** @type {((inputs?: Rubrics_Builtin_Plan_Sharpen_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Builtin_Plan_Sharpen_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_builtin_plan_sharpen_title(inputs)
	return __en.rubrics_builtin_plan_sharpen_title(inputs)
});
/**
* | output |
* | --- |
* | "Created rubric template {id}" |
*
* @param {Rubrics_Created_NoticeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_created_notice = /** @type {((inputs: Rubrics_Created_NoticeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Created_NoticeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_created_notice(inputs)
	return __en.rubrics_created_notice(inputs)
});
/**
* | output |
* | --- |
* | "No custom rubrics found in .owlgate/rubrics/ or ~/.config/owlgate/rubrics/" |
*
* @param {Rubrics_Empty_CustomInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_empty_custom = /** @type {((inputs?: Rubrics_Empty_CustomInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Empty_CustomInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_empty_custom(inputs)
	return __en.rubrics_empty_custom(inputs)
});
/**
* | output |
* | --- |
* | "Advisory" |
*
* @param {Rubrics_Enforcement_AdvisoryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_enforcement_advisory = /** @type {((inputs?: Rubrics_Enforcement_AdvisoryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Enforcement_AdvisoryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_enforcement_advisory(inputs)
	return __en.rubrics_enforcement_advisory(inputs)
});
/**
* | output |
* | --- |
* | "Blocking" |
*
* @param {Rubrics_Enforcement_BlockingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_enforcement_blocking = /** @type {((inputs?: Rubrics_Enforcement_BlockingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Enforcement_BlockingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_enforcement_blocking(inputs)
	return __en.rubrics_enforcement_blocking(inputs)
});
/**
* | output |
* | --- |
* | "Enforcement" |
*
* @param {Rubrics_Enforcement_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_enforcement_label = /** @type {((inputs?: Rubrics_Enforcement_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Enforcement_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_enforcement_label(inputs)
	return __en.rubrics_enforcement_label(inputs)
});
/**
* | output |
* | --- |
* | "Off" |
*
* @param {Rubrics_Enforcement_OffInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_enforcement_off = /** @type {((inputs?: Rubrics_Enforcement_OffInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Enforcement_OffInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_enforcement_off(inputs)
	return __en.rubrics_enforcement_off(inputs)
});
/**
* | output |
* | --- |
* | "Custom · repo/* · user/*" |
*
* @param {Rubrics_Group_CustomInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_group_custom = /** @type {((inputs?: Rubrics_Group_CustomInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Group_CustomInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_group_custom(inputs)
	return __en.rubrics_group_custom(inputs)
});
/**
* | output |
* | --- |
* | "Oracle · Plan & Decide" |
*
* @param {Rubrics_Group_OracleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_group_oracle = /** @type {((inputs?: Rubrics_Group_OracleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Group_OracleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_group_oracle(inputs)
	return __en.rubrics_group_oracle(inputs)
});
/**
* | output |
* | --- |
* | "Reviewer · Code review" |
*
* @param {Rubrics_Group_ReviewerInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_group_reviewer = /** @type {((inputs?: Rubrics_Group_ReviewerInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Group_ReviewerInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_group_reviewer(inputs)
	return __en.rubrics_group_reviewer(inputs)
});
/**
* | output |
* | --- |
* | "Paths: {paths}" |
*
* @param {Rubrics_Meta_PathsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_meta_paths = /** @type {((inputs: Rubrics_Meta_PathsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Meta_PathsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_meta_paths(inputs)
	return __en.rubrics_meta_paths(inputs)
});
/**
* | output |
* | --- |
* | "Paths: ignored on Plan/Decide" |
*
* @param {Rubrics_Meta_Paths_NondiffInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_meta_paths_nondiff = /** @type {((inputs?: Rubrics_Meta_Paths_NondiffInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Meta_Paths_NondiffInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_meta_paths_nondiff(inputs)
	return __en.rubrics_meta_paths_nondiff(inputs)
});
/**
* | output |
* | --- |
* | "Roles: {roles} · {tokens} tok" |
*
* @param {Rubrics_Meta_Roles_TokensInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_meta_roles_tokens = /** @type {((inputs: Rubrics_Meta_Roles_TokensInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Meta_Roles_TokensInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_meta_roles_tokens(inputs)
	return __en.rubrics_meta_roles_tokens(inputs)
});
/**
* | output |
* | --- |
* | "Source: {path}" |
*
* @param {Rubrics_Meta_SourceInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_meta_source = /** @type {((inputs: Rubrics_Meta_SourceInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Meta_SourceInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_meta_source(inputs)
	return __en.rubrics_meta_source(inputs)
});
/**
* | output |
* | --- |
* | "Create" |
*
* @param {Rubrics_New_CreateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_new_create = /** @type {((inputs?: Rubrics_New_CreateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_New_CreateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_new_create(inputs)
	return __en.rubrics_new_create(inputs)
});
/**
* | output |
* | --- |
* | "Rubric slug (e.g. sql-safety)" |
*
* @param {Rubrics_New_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_new_placeholder = /** @type {((inputs?: Rubrics_New_PlaceholderInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_New_PlaceholderInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_new_placeholder(inputs)
	return __en.rubrics_new_placeholder(inputs)
});
/**
* | output |
* | --- |
* | "+ New rubric template" |
*
* @param {Rubrics_New_TemplateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_new_template = /** @type {((inputs?: Rubrics_New_TemplateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_New_TemplateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_new_template(inputs)
	return __en.rubrics_new_template(inputs)
});
/**
* | output |
* | --- |
* | "Open file" |
*
* @param {Rubrics_Open_FileInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_open_file = /** @type {((inputs?: Rubrics_Open_FileInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Open_FileInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_open_file(inputs)
	return __en.rubrics_open_file(inputs)
});
/**
* | output |
* | --- |
* | "Active rubrics exceed stage token budget ({tokens}/{max} tok)" |
*
* @param {Rubrics_Over_BudgetInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_over_budget = /** @type {((inputs: Rubrics_Over_BudgetInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Over_BudgetInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_over_budget(inputs)
	return __en.rubrics_over_budget(inputs)
});
/**
* | output |
* | --- |
* | "Override" |
*
* @param {Rubrics_Override_IndicatorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_override_indicator = /** @type {((inputs?: Rubrics_Override_IndicatorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Override_IndicatorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_override_indicator(inputs)
	return __en.rubrics_override_indicator(inputs)
});
/**
* | output |
* | --- |
* | "Pre-scan" |
*
* @param {Rubrics_Precheck_TagInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_precheck_tag = /** @type {((inputs?: Rubrics_Precheck_TagInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Precheck_TagInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_precheck_tag(inputs)
	return __en.rubrics_precheck_tag(inputs)
});
/**
* | output |
* | --- |
* | "Creating rubric templates is only supported on the local host" |
*
* @param {Rubrics_Remote_Create_UnsupportedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_remote_create_unsupported = /** @type {((inputs?: Rubrics_Remote_Create_UnsupportedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Remote_Create_UnsupportedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_remote_create_unsupported(inputs)
	return __en.rubrics_remote_create_unsupported(inputs)
});
/**
* | output |
* | --- |
* | "Available on local host only" |
*
* @param {Rubrics_Remote_Local_OnlyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_remote_local_only = /** @type {((inputs?: Rubrics_Remote_Local_OnlyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Remote_Local_OnlyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_remote_local_only(inputs)
	return __en.rubrics_remote_local_only(inputs)
});
/**
* | output |
* | --- |
* | "Built-in" |
*
* @param {Rubrics_Source_BuiltinInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_source_builtin = /** @type {((inputs?: Rubrics_Source_BuiltinInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Source_BuiltinInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_source_builtin(inputs)
	return __en.rubrics_source_builtin(inputs)
});
/**
* | output |
* | --- |
* | "Global" |
*
* @param {Rubrics_Source_GlobalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_source_global = /** @type {((inputs?: Rubrics_Source_GlobalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Source_GlobalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_source_global(inputs)
	return __en.rubrics_source_global(inputs)
});
/**
* | output |
* | --- |
* | "Repo" |
*
* @param {Rubrics_Source_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_source_repo = /** @type {((inputs?: Rubrics_Source_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Source_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_source_repo(inputs)
	return __en.rubrics_source_repo(inputs)
});
/**
* | output |
* | --- |
* | "Arbitrate" |
*
* @param {Rubrics_Stage_ArbitrateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_stage_arbitrate = /** @type {((inputs?: Rubrics_Stage_ArbitrateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Stage_ArbitrateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_stage_arbitrate(inputs)
	return __en.rubrics_stage_arbitrate(inputs)
});
/**
* | output |
* | --- |
* | "Decide" |
*
* @param {Rubrics_Stage_DecideInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_stage_decide = /** @type {((inputs?: Rubrics_Stage_DecideInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Stage_DecideInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_stage_decide(inputs)
	return __en.rubrics_stage_decide(inputs)
});
/**
* | output |
* | --- |
* | "Plan" |
*
* @param {Rubrics_Stage_PlanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_stage_plan = /** @type {((inputs?: Rubrics_Stage_PlanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Stage_PlanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_stage_plan(inputs)
	return __en.rubrics_stage_plan(inputs)
});
/**
* | output |
* | --- |
* | "Review" |
*
* @param {Rubrics_Stage_ReviewInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_stage_review = /** @type {((inputs?: Rubrics_Stage_ReviewInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Stage_ReviewInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_stage_review(inputs)
	return __en.rubrics_stage_review(inputs)
});
/**
* | output |
* | --- |
* | "{active} active · {tokens}/{max} tok" |
*
* @param {Rubrics_SummaryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_summary = /** @type {((inputs: Rubrics_SummaryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_SummaryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_summary(inputs)
	return __en.rubrics_summary(inputs)
});
/**
* | output |
* | --- |
* | "None active · 0/{max} tok" |
*
* @param {Rubrics_Summary_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_summary_empty = /** @type {((inputs: Rubrics_Summary_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_Summary_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_summary_empty(inputs)
	return __en.rubrics_summary_empty(inputs)
});
/**
* | output |
* | --- |
* | "Rubrics" |
*
* @param {Rubrics_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const rubrics_title = /** @type {((inputs?: Rubrics_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Rubrics_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.rubrics_title(inputs)
	return __en.rubrics_title(inputs)
});
/**
* | output |
* | --- |
* | "Host" |
*
* @param {Scope_HostInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const scope_host = /** @type {((inputs?: Scope_HostInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Scope_HostInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.scope_host(inputs)
	return __en.scope_host(inputs)
});
/**
* | output |
* | --- |
* | "Project" |
*
* @param {Scope_ProjectInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const scope_project = /** @type {((inputs?: Scope_ProjectInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Scope_ProjectInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.scope_project(inputs)
	return __en.scope_project(inputs)
});
/**
* | output |
* | --- |
* | "Worktree" |
*
* @param {Scope_WorktreeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const scope_worktree = /** @type {((inputs?: Scope_WorktreeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Scope_WorktreeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.scope_worktree(inputs)
	return __en.scope_worktree(inputs)
});
/**
* | output |
* | --- |
* | "Add candidate" |
*
* @param {Settings_Add_CandidateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_add_candidate = /** @type {((inputs?: Settings_Add_CandidateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Add_CandidateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_add_candidate(inputs)
	return __en.settings_add_candidate(inputs)
});
/**
* | output |
* | --- |
* | "← Timeline" |
*
* @param {Settings_Back_TimelineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_back_timeline = /** @type {((inputs?: Settings_Back_TimelineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Back_TimelineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_back_timeline(inputs)
	return __en.settings_back_timeline(inputs)
});
/**
* | output |
* | --- |
* | "Plan 💡 · Review 🔦 · Arbitrate 🧭 · Human ❗ (auto-prefixed to worktree title, restored when done)" |
*
* @param {Settings_Badge_Desc_EmojiInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_badge_desc_emoji = /** @type {((inputs?: Settings_Badge_Desc_EmojiInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Badge_Desc_EmojiInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_badge_desc_emoji(inputs)
	return __en.settings_badge_desc_emoji(inputs)
});
/**
* | output |
* | --- |
* | "Plan ◇ · Review ◎ · Arbitrate ◈ · Human ❗ (auto-prefixed to worktree title, restored when done; CLI minimal style)" |
*
* @param {Settings_Badge_Desc_MinimalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_badge_desc_minimal = /** @type {((inputs?: Settings_Badge_Desc_MinimalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Badge_Desc_MinimalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_badge_desc_minimal(inputs)
	return __en.settings_badge_desc_minimal(inputs)
});
/**
* | output |
* | --- |
* | "Plan [Plan] · Review [Rev] · Arbitrate [Arb] · Human [Human] (auto-prefixed to worktree title, restored when done; CLI text style)" |
*
* @param {Settings_Badge_Desc_TextInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_badge_desc_text = /** @type {((inputs?: Settings_Badge_Desc_TextInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Badge_Desc_TextInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_badge_desc_text(inputs)
	return __en.settings_badge_desc_text(inputs)
});
/**
* | output |
* | --- |
* | "Worktree status badge help" |
*
* @param {Settings_Badge_Info_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_badge_info_label = /** @type {((inputs?: Settings_Badge_Info_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Badge_Info_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_badge_info_label(inputs)
	return __en.settings_badge_info_label(inputs)
});
/**
* | output |
* | --- |
* | "Worktree status badge" |
*
* @param {Settings_Badge_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_badge_title = /** @type {((inputs?: Settings_Badge_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Badge_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_badge_title(inputs)
	return __en.settings_badge_title(inputs)
});
/**
* | output |
* | --- |
* | "Cached catalog" |
*
* @param {Settings_Cand_Cached_CatalogInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_cached_catalog = /** @type {((inputs?: Settings_Cand_Cached_CatalogInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Cached_CatalogInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_cached_catalog(inputs)
	return __en.settings_cand_cached_catalog(inputs)
});
/**
* | output |
* | --- |
* | "Current setting" |
*
* @param {Settings_Cand_Current_CfgInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_current_cfg = /** @type {((inputs?: Settings_Cand_Current_CfgInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Current_CfgInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_current_cfg(inputs)
	return __en.settings_cand_current_cfg(inputs)
});
/**
* | output |
* | --- |
* | "Remove {role} candidate {index}" |
*
* @param {Settings_Cand_Delete_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_delete_aria = /** @type {((inputs: Settings_Cand_Delete_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Delete_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_delete_aria(inputs)
	return __en.settings_cand_delete_aria(inputs)
});
/**
* | output |
* | --- |
* | "Remove candidate" |
*
* @param {Settings_Cand_Delete_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_delete_tip = /** @type {((inputs?: Settings_Cand_Delete_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Delete_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_delete_tip(inputs)
	return __en.settings_cand_delete_tip(inputs)
});
/**
* | output |
* | --- |
* | "Effort" |
*
* @param {Settings_Cand_EffortInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_effort = /** @type {((inputs?: Settings_Cand_EffortInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_EffortInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_effort(inputs)
	return __en.settings_cand_effort(inputs)
});
/**
* | output |
* | --- |
* | "{role} cross-family policy" |
*
* @param {Settings_Cand_Family_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_family_aria = /** @type {((inputs: Settings_Cand_Family_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Family_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_family_aria(inputs)
	return __en.settings_cand_family_aria(inputs)
});
/**
* | output |
* | --- |
* | "{role} candidate {index}" |
*
* @param {Settings_Cand_List_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_list_aria = /** @type {((inputs: Settings_Cand_List_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_List_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_list_aria(inputs)
	return __en.settings_cand_list_aria(inputs)
});
/**
* | output |
* | --- |
* | "Loading models…" |
*
* @param {Settings_Cand_Loading_ModelsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_loading_models = /** @type {((inputs?: Settings_Cand_Loading_ModelsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Loading_ModelsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_loading_models(inputs)
	return __en.settings_cand_loading_models(inputs)
});
/**
* | output |
* | --- |
* | "{role} candidate {index} model ID" |
*
* @param {Settings_Cand_Model_Id_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_model_id_aria = /** @type {((inputs: Settings_Cand_Model_Id_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Model_Id_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_model_id_aria(inputs)
	return __en.settings_cand_model_id_aria(inputs)
});
/**
* | output |
* | --- |
* | "Enter model name (e.g. gpt-6.2-astra)" |
*
* @param {Settings_Cand_Model_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_model_placeholder = /** @type {((inputs?: Settings_Cand_Model_PlaceholderInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Model_PlaceholderInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_model_placeholder(inputs)
	return __en.settings_cand_model_placeholder(inputs)
});
/**
* | output |
* | --- |
* | "Move {role} candidate {index} down" |
*
* @param {Settings_Cand_Move_Down_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_move_down_aria = /** @type {((inputs: Settings_Cand_Move_Down_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Move_Down_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_move_down_aria(inputs)
	return __en.settings_cand_move_down_aria(inputs)
});
/**
* | output |
* | --- |
* | "Move down" |
*
* @param {Settings_Cand_Move_Down_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_move_down_tip = /** @type {((inputs?: Settings_Cand_Move_Down_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Move_Down_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_move_down_tip(inputs)
	return __en.settings_cand_move_down_tip(inputs)
});
/**
* | output |
* | --- |
* | "Move {role} candidate {index} up" |
*
* @param {Settings_Cand_Move_Up_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_move_up_aria = /** @type {((inputs: Settings_Cand_Move_Up_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Move_Up_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_move_up_aria(inputs)
	return __en.settings_cand_move_up_aria(inputs)
});
/**
* | output |
* | --- |
* | "Move up" |
*
* @param {Settings_Cand_Move_Up_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_move_up_tip = /** @type {((inputs?: Settings_Cand_Move_Up_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Move_Up_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_move_up_tip(inputs)
	return __en.settings_cand_move_up_tip(inputs)
});
/**
* | output |
* | --- |
* | "No matching models" |
*
* @param {Settings_Cand_No_MatchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_no_match = /** @type {((inputs?: Settings_Cand_No_MatchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_No_MatchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_no_match(inputs)
	return __en.settings_cand_no_match(inputs)
});
/**
* | output |
* | --- |
* | "{role} candidate {index} available models" |
*
* @param {Settings_Cand_Options_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_options_aria = /** @type {((inputs: Settings_Cand_Options_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Options_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_options_aria(inputs)
	return __en.settings_cand_options_aria(inputs)
});
/**
* | output |
* | --- |
* | "Select model" |
*
* @param {Settings_Cand_Pick_ModelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_pick_model = /** @type {((inputs?: Settings_Cand_Pick_ModelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Pick_ModelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_pick_model(inputs)
	return __en.settings_cand_pick_model(inputs)
});
/**
* | output |
* | --- |
* | "Close model picker" |
*
* @param {Settings_Cand_Picker_Close_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_picker_close_aria = /** @type {((inputs?: Settings_Cand_Picker_Close_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Picker_Close_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_picker_close_aria(inputs)
	return __en.settings_cand_picker_close_aria(inputs)
});
/**
* | output |
* | --- |
* | "Primary" |
*
* @param {Settings_Cand_PrimaryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_primary = /** @type {((inputs?: Settings_Cand_PrimaryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_PrimaryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_primary(inputs)
	return __en.settings_cand_primary(inputs)
});
/**
* | output |
* | --- |
* | "Refresh model catalog" |
*
* @param {Settings_Cand_Refresh_Models_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_refresh_models_aria = /** @type {((inputs?: Settings_Cand_Refresh_Models_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Refresh_Models_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_refresh_models_aria(inputs)
	return __en.settings_cand_refresh_models_aria(inputs)
});
/**
* | output |
* | --- |
* | "Reload model catalog" |
*
* @param {Settings_Cand_Refresh_Models_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_refresh_models_tip = /** @type {((inputs?: Settings_Cand_Refresh_Models_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Refresh_Models_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_refresh_models_tip(inputs)
	return __en.settings_cand_refresh_models_tip(inputs)
});
/**
* | output |
* | --- |
* | "Search models for {role} candidate {index}" |
*
* @param {Settings_Cand_Search_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_search_aria = /** @type {((inputs: Settings_Cand_Search_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Search_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_search_aria(inputs)
	return __en.settings_cand_search_aria(inputs)
});
/**
* | output |
* | --- |
* | "Search all agents and models…" |
*
* @param {Settings_Cand_Search_PlaceholderInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_search_placeholder = /** @type {((inputs?: Settings_Cand_Search_PlaceholderInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Search_PlaceholderInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_search_placeholder(inputs)
	return __en.settings_cand_search_placeholder(inputs)
});
/**
* | output |
* | --- |
* | "Picks first available in order" |
*
* @param {Settings_Cand_SubtitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_subtitle = /** @type {((inputs?: Settings_Cand_SubtitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_SubtitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_subtitle(inputs)
	return __en.settings_cand_subtitle(inputs)
});
/**
* | output |
* | --- |
* | "Catalog unavailable" |
*
* @param {Settings_Cand_Unavail_CatalogInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_unavail_catalog = /** @type {((inputs?: Settings_Cand_Unavail_CatalogInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Unavail_CatalogInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_unavail_catalog(inputs)
	return __en.settings_cand_unavail_catalog(inputs)
});
/**
* | output |
* | --- |
* | "Not installed on host" |
*
* @param {Settings_Cand_Unavail_HostInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_unavail_host = /** @type {((inputs?: Settings_Cand_Unavail_HostInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Unavail_HostInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_unavail_host(inputs)
	return __en.settings_cand_unavail_host(inputs)
});
/**
* | output |
* | --- |
* | "Login renewal due" |
*
* @param {Settings_Cand_Unavail_RenewalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_unavail_renewal = /** @type {((inputs?: Settings_Cand_Unavail_RenewalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Unavail_RenewalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_unavail_renewal(inputs)
	return __en.settings_cand_unavail_renewal(inputs)
});
/**
* | output |
* | --- |
* | "Not signed in" |
*
* @param {Settings_Cand_Unavail_Signed_OutInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_cand_unavail_signed_out = /** @type {((inputs?: Settings_Cand_Unavail_Signed_OutInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Cand_Unavail_Signed_OutInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_cand_unavail_signed_out(inputs)
	return __en.settings_cand_unavail_signed_out(inputs)
});
/**
* | output |
* | --- |
* | "Clear overrides" |
*
* @param {Settings_Clear_OverridesInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_clear_overrides = /** @type {((inputs?: Settings_Clear_OverridesInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Clear_OverridesInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_clear_overrides(inputs)
	return __en.settings_clear_overrides(inputs)
});
/**
* | output |
* | --- |
* | "Discard" |
*
* @param {Settings_Discard_BtnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_discard_btn = /** @type {((inputs?: Settings_Discard_BtnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Discard_BtnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_discard_btn(inputs)
	return __en.settings_discard_btn(inputs)
});
/**
* | output |
* | --- |
* | "Unsaved edits in current scope. Discard?" |
*
* @param {Settings_Discard_PromptInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_discard_prompt = /** @type {((inputs?: Settings_Discard_PromptInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Discard_PromptInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_discard_prompt(inputs)
	return __en.settings_discard_prompt(inputs)
});
/**
* | output |
* | --- |
* | "Editing: {name}" |
*
* @param {Settings_Editing_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_editing_repo = /** @type {((inputs: Settings_Editing_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Editing_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_editing_repo(inputs)
	return __en.settings_editing_repo(inputs)
});
/**
* | output |
* | --- |
* | "Global default" |
*
* @param {Settings_Global_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_global_default = /** @type {((inputs?: Settings_Global_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Global_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_global_default(inputs)
	return __en.settings_global_default(inputs)
});
/**
* | output |
* | --- |
* | "Inherits all from global default" |
*
* @param {Settings_Inherit_AllInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_inherit_all = /** @type {((inputs?: Settings_Inherit_AllInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Inherit_AllInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_inherit_all(inputs)
	return __en.settings_inherit_all(inputs)
});
/**
* | output |
* | --- |
* | "Default" |
*
* @param {Settings_Inherit_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_inherit_default = /** @type {((inputs?: Settings_Inherit_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Inherit_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_inherit_default(inputs)
	return __en.settings_inherit_default(inputs)
});
/**
* | output |
* | --- |
* | "Global" |
*
* @param {Settings_Inherit_GlobalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_inherit_global = /** @type {((inputs?: Settings_Inherit_GlobalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Inherit_GlobalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_inherit_global(inputs)
	return __en.settings_inherit_global(inputs)
});
/**
* | output |
* | --- |
* | "Loading policy" |
*
* @param {Settings_Loading_PolicyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loading_policy = /** @type {((inputs?: Settings_Loading_PolicyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loading_PolicyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loading_policy(inputs)
	return __en.settings_loading_policy(inputs)
});
/**
* | output |
* | --- |
* | "Loading settings" |
*
* @param {Settings_Loading_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loading_title = /** @type {((inputs?: Settings_Loading_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loading_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loading_title(inputs)
	return __en.settings_loading_title(inputs)
});
/**
* | output |
* | --- |
* | "Auto-arbitrate (rounds)" |
*
* @param {Settings_Loop_Arb_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_arb_label = /** @type {((inputs?: Settings_Loop_Arb_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_Arb_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_arb_label(inputs)
	return __en.settings_loop_arb_label(inputs)
});
/**
* | output |
* | --- |
* | "Arbitrate via Oracle after {arb} consecutive blocks (max {max} rounds); rotate session every {rotRounds} rounds or {rotTokens} tokens." |
*
* @param {Settings_Loop_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_desc = /** @type {((inputs: Settings_Loop_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_desc(inputs)
	return __en.settings_loop_desc(inputs)
});
/**
* | output |
* | --- |
* | "Max rounds" |
*
* @param {Settings_Loop_Max_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_max_label = /** @type {((inputs?: Settings_Loop_Max_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_Max_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_max_label(inputs)
	return __en.settings_loop_max_label(inputs)
});
/**
* | output |
* | --- |
* | "Rotate every (rounds)" |
*
* @param {Settings_Loop_Rot_Rounds_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_rot_rounds_label = /** @type {((inputs?: Settings_Loop_Rot_Rounds_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_Rot_Rounds_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_rot_rounds_label(inputs)
	return __en.settings_loop_rot_rounds_label(inputs)
});
/**
* | output |
* | --- |
* | "Rotate tokens" |
*
* @param {Settings_Loop_Rot_Tokens_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_rot_tokens_label = /** @type {((inputs?: Settings_Loop_Rot_Tokens_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_Rot_Tokens_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_rot_tokens_label(inputs)
	return __en.settings_loop_rot_tokens_label(inputs)
});
/**
* | output |
* | --- |
* | "Arb {arb} · Max {max}" |
*
* @param {Settings_Loop_SummaryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_summary = /** @type {((inputs: Settings_Loop_SummaryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_SummaryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_summary(inputs)
	return __en.settings_loop_summary(inputs)
});
/**
* | output |
* | --- |
* | "Loop & Rotation" |
*
* @param {Settings_Loop_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_loop_title = /** @type {((inputs?: Settings_Loop_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Loop_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_loop_title(inputs)
	return __en.settings_loop_title(inputs)
});
/**
* | output |
* | --- |
* | "No models loaded. See Diagnostics under \"Host & System\"." |
*
* @param {Settings_No_Models_WarnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_no_models_warn = /** @type {((inputs?: Settings_No_Models_WarnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_No_Models_WarnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_no_models_warn(inputs)
	return __en.settings_no_models_warn(inputs)
});
/**
* | output |
* | --- |
* | "Plan · Decide · Arbitrate" |
*
* @param {Settings_Oracle_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_oracle_desc = /** @type {((inputs?: Settings_Oracle_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Oracle_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_oracle_desc(inputs)
	return __en.settings_oracle_desc(inputs)
});
/**
* | output |
* | --- |
* | "{count} repo override(s); rest inherit global" |
*
* @param {Settings_Override_CountInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_override_count = /** @type {((inputs: Settings_Override_CountInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Override_CountInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_override_count(inputs)
	return __en.settings_override_count(inputs)
});
/**
* | output |
* | --- |
* | "Repo override" |
*
* @param {Settings_Override_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_override_repo = /** @type {((inputs?: Settings_Override_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Override_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_override_repo(inputs)
	return __en.settings_override_repo(inputs)
});
/**
* | output |
* | --- |
* | "Showing cached models; refresh to retry." |
*
* @param {Settings_Picker_Cached_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_picker_cached_hint = /** @type {((inputs?: Settings_Picker_Cached_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Picker_Cached_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_picker_cached_hint(inputs)
	return __en.settings_picker_cached_hint(inputs)
});
/**
* | output |
* | --- |
* | "{agent} is signed out. Sign in, then refresh." |
*
* @param {Settings_Picker_Signed_OutInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_picker_signed_out = /** @type {((inputs: Settings_Picker_Signed_OutInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Picker_Signed_OutInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_picker_signed_out(inputs)
	return __en.settings_picker_signed_out(inputs)
});
/**
* | output |
* | --- |
* | "{agent} login token expired. Run {cmd} once in a terminal, then refresh." |
*
* @param {Settings_Picker_Stale_TokenInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_picker_stale_token = /** @type {((inputs: Settings_Picker_Stale_TokenInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Picker_Stale_TokenInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_picker_stale_token(inputs)
	return __en.settings_picker_stale_token(inputs)
});
/**
* | output |
* | --- |
* | "Catalog unavailable; refresh to retry." |
*
* @param {Settings_Picker_Unavail_HintInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_picker_unavail_hint = /** @type {((inputs?: Settings_Picker_Unavail_HintInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Picker_Unavail_HintInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_picker_unavail_hint(inputs)
	return __en.settings_picker_unavail_hint(inputs)
});
/**
* | output |
* | --- |
* | "Promoted to global default and cleared repo override" |
*
* @param {Settings_Promoted_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_promoted_ok = /** @type {((inputs?: Settings_Promoted_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Promoted_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_promoted_ok(inputs)
	return __en.settings_promoted_ok(inputs)
});
/**
* | output |
* | --- |
* | "This repo" |
*
* @param {Settings_Repo_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_repo_label = /** @type {((inputs?: Settings_Repo_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Repo_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_repo_label(inputs)
	return __en.settings_repo_label(inputs)
});
/**
* | output |
* | --- |
* | "Repo {name}" |
*
* @param {Settings_Repo_NamedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_repo_named = /** @type {((inputs: Settings_Repo_NamedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Repo_NamedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_repo_named(inputs)
	return __en.settings_repo_named(inputs)
});
/**
* | output |
* | --- |
* | "Override ↺" |
*
* @param {Settings_Repo_Override_BadgeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_repo_override_badge = /** @type {((inputs?: Settings_Repo_Override_BadgeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Repo_Override_BadgeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_repo_override_badge(inputs)
	return __en.settings_repo_override_badge(inputs)
});
/**
* | output |
* | --- |
* | "{name} (overrides)" |
*
* @param {Settings_Repo_Override_OptInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_repo_override_opt = /** @type {((inputs: Settings_Repo_Override_OptInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Repo_Override_OptInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_repo_override_opt(inputs)
	return __en.settings_repo_override_opt(inputs)
});
/**
* | output |
* | --- |
* | "Save or discard current edits first" |
*
* @param {Settings_Repo_Override_Reset_Dirty_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_repo_override_reset_dirty_tip = /** @type {((inputs?: Settings_Repo_Override_Reset_Dirty_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Repo_Override_Reset_Dirty_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_repo_override_reset_dirty_tip(inputs)
	return __en.settings_repo_override_reset_dirty_tip(inputs)
});
/**
* | output |
* | --- |
* | "Reset to inherit global default" |
*
* @param {Settings_Repo_Override_Reset_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_repo_override_reset_tip = /** @type {((inputs?: Settings_Repo_Override_Reset_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Repo_Override_Reset_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_repo_override_reset_tip(inputs)
	return __en.settings_repo_override_reset_tip(inputs)
});
/**
* | output |
* | --- |
* | "Code review" |
*
* @param {Settings_Reviewer_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_reviewer_desc = /** @type {((inputs?: Settings_Reviewer_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Reviewer_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_reviewer_desc(inputs)
	return __en.settings_reviewer_desc(inputs)
});
/**
* | output |
* | --- |
* | "Scope" |
*
* @param {Settings_Scope_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_scope_label = /** @type {((inputs?: Settings_Scope_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Scope_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_scope_label(inputs)
	return __en.settings_scope_label(inputs)
});
/**
* | output |
* | --- |
* | "Switch to {name}" |
*
* @param {Settings_Switch_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_switch_repo = /** @type {((inputs: Settings_Switch_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Switch_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_switch_repo(inputs)
	return __en.settings_switch_repo(inputs)
});
/**
* | output |
* | --- |
* | "Policy" |
*
* @param {Settings_Tab_PolicyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_tab_policy = /** @type {((inputs?: Settings_Tab_PolicyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Tab_PolicyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_tab_policy(inputs)
	return __en.settings_tab_policy(inputs)
});
/**
* | output |
* | --- |
* | "Policy •" |
*
* @param {Settings_Tab_Policy_DirtyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_tab_policy_dirty = /** @type {((inputs?: Settings_Tab_Policy_DirtyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Tab_Policy_DirtyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_tab_policy_dirty(inputs)
	return __en.settings_tab_policy_dirty(inputs)
});
/**
* | output |
* | --- |
* | "Host & System" |
*
* @param {Settings_Tab_SystemInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_tab_system = /** @type {((inputs?: Settings_Tab_SystemInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Tab_SystemInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_tab_system(inputs)
	return __en.settings_tab_system(inputs)
});
/**
* | output |
* | --- |
* | "Settings" |
*
* @param {Settings_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_title = /** @type {((inputs?: Settings_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_title(inputs)
	return __en.settings_title(inputs)
});
/**
* | output |
* | --- |
* | "Settings •" |
*
* @param {Settings_Title_DirtyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_title_dirty = /** @type {((inputs?: Settings_Title_DirtyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Title_DirtyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_title_dirty(inputs)
	return __en.settings_title_dirty(inputs)
});
/**
* | output |
* | --- |
* | "Restored global inheritance" |
*
* @param {Settings_Unset_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const settings_unset_ok = /** @type {((inputs?: Settings_Unset_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Settings_Unset_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.settings_unset_ok(inputs)
	return __en.settings_unset_ok(inputs)
});
/**
* | output |
* | --- |
* | "Approve" |
*
* @param {Status_ApproveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_approve = /** @type {((inputs?: Status_ApproveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_ApproveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_approve(inputs)
	return __en.status_approve(inputs)
});
/**
* | output |
* | --- |
* | "Block" |
*
* @param {Status_BlockInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_block = /** @type {((inputs?: Status_BlockInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_BlockInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_block(inputs)
	return __en.status_block(inputs)
});
/**
* | output |
* | --- |
* | "Decided" |
*
* @param {Status_DecidedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_decided = /** @type {((inputs?: Status_DecidedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_DecidedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_decided(inputs)
	return __en.status_decided(inputs)
});
/**
* | output |
* | --- |
* | "Chose {option}" |
*
* @param {Status_Decided_OptInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_decided_opt = /** @type {((inputs: Status_Decided_OptInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_Decided_OptInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_decided_opt(inputs)
	return __en.status_decided_opt(inputs)
});
/**
* | output |
* | --- |
* | "Error" |
*
* @param {Status_ErrorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_error = /** @type {((inputs?: Status_ErrorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_ErrorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_error(inputs)
	return __en.status_error(inputs)
});
/**
* | output |
* | --- |
* | "Human" |
*
* @param {Status_HumanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_human = /** @type {((inputs?: Status_HumanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_HumanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_human(inputs)
	return __en.status_human(inputs)
});
/**
* | output |
* | --- |
* | "No runs" |
*
* @param {Status_IdleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_idle = /** @type {((inputs?: Status_IdleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_IdleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_idle(inputs)
	return __en.status_idle(inputs)
});
/**
* | output |
* | --- |
* | "Pass" |
*
* @param {Status_PassInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_pass = /** @type {((inputs?: Status_PassInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_PassInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_pass(inputs)
	return __en.status_pass(inputs)
});
/**
* | output |
* | --- |
* | "Revise" |
*
* @param {Status_ReviseInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_revise = /** @type {((inputs?: Status_ReviseInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_ReviseInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_revise(inputs)
	return __en.status_revise(inputs)
});
/**
* | output |
* | --- |
* | "Ruled" |
*
* @param {Status_RuledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_ruled = /** @type {((inputs?: Status_RuledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_RuledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_ruled(inputs)
	return __en.status_ruled(inputs)
});
/**
* | output |
* | --- |
* | "Running" |
*
* @param {Status_RunningInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_running = /** @type {((inputs?: Status_RunningInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_RunningInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_running(inputs)
	return __en.status_running(inputs)
});
/**
* | output |
* | --- |
* | "Skipped" |
*
* @param {Status_SkippedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_skipped = /** @type {((inputs?: Status_SkippedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_SkippedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_skipped(inputs)
	return __en.status_skipped(inputs)
});
/**
* | output |
* | --- |
* | "Tampered" |
*
* @param {Status_TamperedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const status_tampered = /** @type {((inputs?: Status_TamperedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Status_TamperedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.status_tampered(inputs)
	return __en.status_tampered(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · Delegated" |
*
* @param {Statusbar_DelegatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_delegated = /** @type {((inputs?: Statusbar_DelegatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_DelegatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_delegated(inputs)
	return __en.statusbar_delegated(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · Disconnected" |
*
* @param {Statusbar_DisconnectedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_disconnected = /** @type {((inputs?: Statusbar_DisconnectedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_DisconnectedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_disconnected(inputs)
	return __en.statusbar_disconnected(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · {count} Human" |
*
* @param {Statusbar_Human_ManyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_human_many = /** @type {((inputs: Statusbar_Human_ManyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Human_ManyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_human_many(inputs)
	return __en.statusbar_human_many(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · Human" |
*
* @param {Statusbar_Human_OneInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_human_one = /** @type {((inputs?: Statusbar_Human_OneInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Human_OneInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_human_one(inputs)
	return __en.statusbar_human_one(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · Offline" |
*
* @param {Statusbar_OfflineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_offline = /** @type {((inputs?: Statusbar_OfflineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_OfflineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_offline(inputs)
	return __en.statusbar_offline(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · Paused" |
*
* @param {Statusbar_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_paused = /** @type {((inputs?: Statusbar_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_paused(inputs)
	return __en.statusbar_paused(inputs)
});
/**
* | output |
* | --- |
* | "· Delegated" |
*
* @param {Statusbar_Resting_PillInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_resting_pill = /** @type {((inputs?: Statusbar_Resting_PillInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Resting_PillInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_resting_pill(inputs)
	return __en.statusbar_resting_pill(inputs)
});
/**
* | output |
* | --- |
* | "· Delegated" |
*
* @param {Statusbar_Resting_SuffixInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_resting_suffix = /** @type {((inputs?: Statusbar_Resting_SuffixInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Resting_SuffixInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_resting_suffix(inputs)
	return __en.statusbar_resting_suffix(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · {count} running{resting}" |
*
* @param {Statusbar_Running_ManyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_running_many = /** @type {((inputs: Statusbar_Running_ManyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Running_ManyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_running_many(inputs)
	return __en.statusbar_running_many(inputs)
});
/**
* | output |
* | --- |
* | "· +{count} more running" |
*
* @param {Statusbar_Running_MoreInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_running_more = /** @type {((inputs: Statusbar_Running_MoreInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Running_MoreInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_running_more(inputs)
	return __en.statusbar_running_more(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · {stage}{resting}" |
*
* @param {Statusbar_Running_OneInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_running_one = /** @type {((inputs: Statusbar_Running_OneInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Running_OneInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_running_one(inputs)
	return __en.statusbar_running_one(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate · {stage} (+{extra}){resting}" |
*
* @param {Statusbar_Running_Primary_PlusInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_running_primary_plus = /** @type {((inputs: Statusbar_Running_Primary_PlusInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Running_Primary_PlusInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_running_primary_plus(inputs)
	return __en.statusbar_running_primary_plus(inputs)
});
/**
* | output |
* | --- |
* | "Arbitrating" |
*
* @param {Statusbar_Stage_ArbitrateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_stage_arbitrate = /** @type {((inputs?: Statusbar_Stage_ArbitrateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Stage_ArbitrateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_stage_arbitrate(inputs)
	return __en.statusbar_stage_arbitrate(inputs)
});
/**
* | output |
* | --- |
* | "Deciding" |
*
* @param {Statusbar_Stage_DecideInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_stage_decide = /** @type {((inputs?: Statusbar_Stage_DecideInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Stage_DecideInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_stage_decide(inputs)
	return __en.statusbar_stage_decide(inputs)
});
/**
* | output |
* | --- |
* | "Planning" |
*
* @param {Statusbar_Stage_PlanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_stage_plan = /** @type {((inputs?: Statusbar_Stage_PlanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Stage_PlanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_stage_plan(inputs)
	return __en.statusbar_stage_plan(inputs)
});
/**
* | output |
* | --- |
* | "Planning R{round}" |
*
* @param {Statusbar_Stage_Plan_RoundInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_stage_plan_round = /** @type {((inputs: Statusbar_Stage_Plan_RoundInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Stage_Plan_RoundInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_stage_plan_round(inputs)
	return __en.statusbar_stage_plan_round(inputs)
});
/**
* | output |
* | --- |
* | "Reviewing R{round}" |
*
* @param {Statusbar_Stage_ReviewInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_stage_review = /** @type {((inputs: Statusbar_Stage_ReviewInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Stage_ReviewInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_stage_review(inputs)
	return __en.statusbar_stage_review(inputs)
});
/**
* | output |
* | --- |
* | "Running" |
*
* @param {Statusbar_Stage_RunningInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_stage_running = /** @type {((inputs?: Statusbar_Stage_RunningInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Stage_RunningInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_stage_running(inputs)
	return __en.statusbar_stage_running(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}): Active — click to toggle sidebar" |
*
* @param {Statusbar_Tip_ActiveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_active = /** @type {((inputs: Statusbar_Tip_ActiveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_ActiveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_active(inputs)
	return __en.statusbar_tip_active(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}): CLI not installed — click to toggle sidebar" |
*
* @param {Statusbar_Tip_Cli_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_cli_missing = /** @type {((inputs: Statusbar_Tip_Cli_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_Cli_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_cli_missing(inputs)
	return __en.statusbar_tip_cli_missing(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate: click to toggle sidebar" |
*
* @param {Statusbar_Tip_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_default = /** @type {((inputs?: Statusbar_Tip_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_default(inputs)
	return __en.statusbar_tip_default(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}): Delegated{rem} — click to toggle sidebar" |
*
* @param {Statusbar_Tip_DelegatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_delegated = /** @type {((inputs: Statusbar_Tip_DelegatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_DelegatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_delegated(inputs)
	return __en.statusbar_tip_delegated(inputs)
});
/**
* | output |
* | --- |
* | "({rem} left)" |
*
* @param {Statusbar_Tip_Delegated_RemInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_delegated_rem = /** @type {((inputs: Statusbar_Tip_Delegated_RemInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_Delegated_RemInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_delegated_rem(inputs)
	return __en.statusbar_tip_delegated_rem(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}{resting}): {count} worktree(s) need human attention — click to toggle sidebar" |
*
* @param {Statusbar_Tip_HumanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_human = /** @type {((inputs: Statusbar_Tip_HumanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_HumanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_human(inputs)
	return __en.statusbar_tip_human(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}): Host offline — click to toggle sidebar" |
*
* @param {Statusbar_Tip_OfflineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_offline = /** @type {((inputs: Statusbar_Tip_OfflineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_OfflineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_offline(inputs)
	return __en.statusbar_tip_offline(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}): Dispatch paused — click to toggle sidebar" |
*
* @param {Statusbar_Tip_PausedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_paused = /** @type {((inputs: Statusbar_Tip_PausedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_PausedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_paused(inputs)
	return __en.statusbar_tip_paused(inputs)
});
/**
* | output |
* | --- |
* | "Click to toggle sidebar" |
*
* @param {Statusbar_Tip_Running_FooterInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_running_footer = /** @type {((inputs?: Statusbar_Tip_Running_FooterInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_Running_FooterInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_running_footer(inputs)
	return __en.statusbar_tip_running_footer(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}{resting}): {count} gate(s) running" |
*
* @param {Statusbar_Tip_Running_HeadInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_running_head = /** @type {((inputs: Statusbar_Tip_Running_HeadInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_Running_HeadInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_running_head(inputs)
	return __en.statusbar_tip_running_head(inputs)
});
/**
* | output |
* | --- |
* | "OwlGate ({host}{resting}): {count} gate(s) running — click to toggle sidebar" |
*
* @param {Statusbar_Tip_Running_InlineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const statusbar_tip_running_inline = /** @type {((inputs: Statusbar_Tip_Running_InlineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Statusbar_Tip_Running_InlineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.statusbar_tip_running_inline(inputs)
	return __en.statusbar_tip_running_inline(inputs)
});
/**
* | output |
* | --- |
* | "Arbitrate" |
*
* @param {Step_ArbitrateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_arbitrate = /** @type {((inputs?: Step_ArbitrateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_ArbitrateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_arbitrate(inputs)
	return __en.step_arbitrate(inputs)
});
/**
* | output |
* | --- |
* | "Decide" |
*
* @param {Step_DecideInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_decide = /** @type {((inputs?: Step_DecideInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_DecideInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_decide(inputs)
	return __en.step_decide(inputs)
});
/**
* | output |
* | --- |
* | "Plan" |
*
* @param {Step_PlanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_plan = /** @type {((inputs?: Step_PlanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_PlanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_plan(inputs)
	return __en.step_plan(inputs)
});
/**
* | output |
* | --- |
* | "Review R{round}" |
*
* @param {Step_ReviewInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_review = /** @type {((inputs: Step_ReviewInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_ReviewInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_review(inputs)
	return __en.step_review(inputs)
});
/**
* | output |
* | --- |
* | "Arbitrating" |
*
* @param {Step_Running_ArbitrateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_running_arbitrate = /** @type {((inputs?: Step_Running_ArbitrateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_Running_ArbitrateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_running_arbitrate(inputs)
	return __en.step_running_arbitrate(inputs)
});
/**
* | output |
* | --- |
* | "Deciding" |
*
* @param {Step_Running_DecideInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_running_decide = /** @type {((inputs?: Step_Running_DecideInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_Running_DecideInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_running_decide(inputs)
	return __en.step_running_decide(inputs)
});
/**
* | output |
* | --- |
* | "Reviewing plan" |
*
* @param {Step_Running_PlanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_running_plan = /** @type {((inputs?: Step_Running_PlanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_Running_PlanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_running_plan(inputs)
	return __en.step_running_plan(inputs)
});
/**
* | output |
* | --- |
* | "Reviewing" |
*
* @param {Step_Running_ReviewInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const step_running_review = /** @type {((inputs?: Step_Running_ReviewInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Step_Running_ReviewInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.step_running_review(inputs)
	return __en.step_running_review(inputs)
});
/**
* | output |
* | --- |
* | "In-process" |
*
* @param {System_Channel_In_ProcessInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_channel_in_process = /** @type {((inputs?: System_Channel_In_ProcessInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Channel_In_ProcessInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_channel_in_process(inputs)
	return __en.system_channel_in_process(inputs)
});
/**
* | output |
* | --- |
* | "orca subprocess" |
*
* @param {System_Channel_Orca_SubInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_channel_orca_sub = /** @type {((inputs?: System_Channel_Orca_SubInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Channel_Orca_SubInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_channel_orca_sub(inputs)
	return __en.system_channel_orca_sub(inputs)
});
/**
* | output |
* | --- |
* | "{kind} ({spawns} proc/call)" |
*
* @param {System_Channel_SpawnsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_channel_spawns = /** @type {((inputs: System_Channel_SpawnsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Channel_SpawnsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_channel_spawns(inputs)
	return __en.system_channel_spawns(inputs)
});
/**
* | output |
* | --- |
* | "Check updates" |
*
* @param {System_Check_UpdateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_check_update = /** @type {((inputs?: System_Check_UpdateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Check_UpdateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_check_update(inputs)
	return __en.system_check_update(inputs)
});
/**
* | output |
* | --- |
* | "Checking…" |
*
* @param {System_Checking_UpdateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_checking_update = /** @type {((inputs?: System_Checking_UpdateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Checking_UpdateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_checking_update(inputs)
	return __en.system_checking_update(inputs)
});
/**
* | output |
* | --- |
* | "CLI newer" |
*
* @param {System_Cli_Newer_BadgeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_newer_badge = /** @type {((inputs?: System_Cli_Newer_BadgeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Newer_BadgeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_newer_badge(inputs)
	return __en.system_cli_newer_badge(inputs)
});
/**
* | output |
* | --- |
* | "v{cli} (newer than plugin v{plugin})" |
*
* @param {System_Cli_Newer_TextInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_newer_text = /** @type {((inputs: System_Cli_Newer_TextInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Newer_TextInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_newer_text(inputs)
	return __en.system_cli_newer_text(inputs)
});
/**
* | output |
* | --- |
* | "Not installed" |
*
* @param {System_Cli_Not_InstalledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_not_installed = /** @type {((inputs?: System_Cli_Not_InstalledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Not_InstalledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_not_installed(inputs)
	return __en.system_cli_not_installed(inputs)
});
/**
* | output |
* | --- |
* | "Outdated" |
*
* @param {System_Cli_Outdated_BadgeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_outdated_badge = /** @type {((inputs?: System_Cli_Outdated_BadgeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Outdated_BadgeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_outdated_badge(inputs)
	return __en.system_cli_outdated_badge(inputs)
});
/**
* | output |
* | --- |
* | "CLI path copied" |
*
* @param {System_Cli_Path_CopiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_path_copied = /** @type {((inputs?: System_Cli_Path_CopiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Path_CopiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_path_copied(inputs)
	return __en.system_cli_path_copied(inputs)
});
/**
* | output |
* | --- |
* | "Copy CLI path" |
*
* @param {System_Cli_Path_Copy_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_path_copy_aria = /** @type {((inputs?: System_Cli_Path_Copy_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Path_Copy_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_path_copy_aria(inputs)
	return __en.system_cli_path_copy_aria(inputs)
});
/**
* | output |
* | --- |
* | "Up to date" |
*
* @param {System_Cli_Up_To_Date_BadgeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_cli_up_to_date_badge = /** @type {((inputs?: System_Cli_Up_To_Date_BadgeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Cli_Up_To_Date_BadgeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_cli_up_to_date_badge(inputs)
	return __en.system_cli_up_to_date_badge(inputs)
});
/**
* | output |
* | --- |
* | "Channel" |
*
* @param {System_Conn_ChannelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_channel = /** @type {((inputs?: System_Conn_ChannelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_ChannelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_channel(inputs)
	return __en.system_conn_channel(inputs)
});
/**
* | output |
* | --- |
* | "Host" |
*
* @param {System_Conn_HostInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_host = /** @type {((inputs?: System_Conn_HostInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_HostInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_host(inputs)
	return __en.system_conn_host(inputs)
});
/**
* | output |
* | --- |
* | "Last sync" |
*
* @param {System_Conn_Last_ContactInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_last_contact = /** @type {((inputs?: System_Conn_Last_ContactInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Last_ContactInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_last_contact(inputs)
	return __en.system_conn_last_contact(inputs)
});
/**
* | output |
* | --- |
* | "Loading last contact time" |
*
* @param {System_Conn_Last_Contact_SkeletonInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_last_contact_skeleton = /** @type {((inputs?: System_Conn_Last_Contact_SkeletonInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Last_Contact_SkeletonInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_last_contact_skeleton(inputs)
	return __en.system_conn_last_contact_skeleton(inputs)
});
/**
* | output |
* | --- |
* | "Latency" |
*
* @param {System_Conn_LatencyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_latency = /** @type {((inputs?: System_Conn_LatencyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_LatencyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_latency(inputs)
	return __en.system_conn_latency(inputs)
});
/**
* | output |
* | --- |
* | "Local" |
*
* @param {System_Conn_Latency_LocalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_latency_local = /** @type {((inputs?: System_Conn_Latency_LocalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Latency_LocalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_latency_local(inputs)
	return __en.system_conn_latency_local(inputs)
});
/**
* | output |
* | --- |
* | "Loading latency" |
*
* @param {System_Conn_Latency_ReadingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_latency_reading = /** @type {((inputs?: System_Conn_Latency_ReadingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Latency_ReadingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_latency_reading(inputs)
	return __en.system_conn_latency_reading(inputs)
});
/**
* | output |
* | --- |
* | "Last {last} · Med {med}" |
*
* @param {System_Conn_Latency_StatsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_latency_stats = /** @type {((inputs: System_Conn_Latency_StatsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Latency_StatsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_latency_stats(inputs)
	return __en.system_conn_latency_stats(inputs)
});
/**
* | output |
* | --- |
* | "Offline" |
*
* @param {System_Conn_OfflineInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_offline = /** @type {((inputs?: System_Conn_OfflineInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_OfflineInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_offline(inputs)
	return __en.system_conn_offline(inputs)
});
/**
* | output |
* | --- |
* | "Healthy" |
*
* @param {System_Conn_OkInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_ok = /** @type {((inputs?: System_Conn_OkInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_OkInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_ok(inputs)
	return __en.system_conn_ok(inputs)
});
/**
* | output |
* | --- |
* | "Ping" |
*
* @param {System_Conn_PingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_ping = /** @type {((inputs?: System_Conn_PingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_PingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_ping(inputs)
	return __en.system_conn_ping(inputs)
});
/**
* | output |
* | --- |
* | "Ping failed" |
*
* @param {System_Conn_Ping_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_ping_failed = /** @type {((inputs?: System_Conn_Ping_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Ping_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_ping_failed(inputs)
	return __en.system_conn_ping_failed(inputs)
});
/**
* | output |
* | --- |
* | "Ping failed: {detail}" |
*
* @param {System_Conn_Ping_Failed_DetailInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_ping_failed_detail = /** @type {((inputs: System_Conn_Ping_Failed_DetailInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Ping_Failed_DetailInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_ping_failed_detail(inputs)
	return __en.system_conn_ping_failed_detail(inputs)
});
/**
* | output |
* | --- |
* | "Pinging…" |
*
* @param {System_Conn_PingingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_pinging = /** @type {((inputs?: System_Conn_PingingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_PingingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_pinging(inputs)
	return __en.system_conn_pinging(inputs)
});
/**
* | output |
* | --- |
* | "Not updated · last sync {clock}" |
*
* @param {System_Conn_Stale_LastInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_stale_last = /** @type {((inputs: System_Conn_Stale_LastInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Stale_LastInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_stale_last(inputs)
	return __en.system_conn_stale_last(inputs)
});
/**
* | output |
* | --- |
* | "Not updated · never connected" |
*
* @param {System_Conn_Stale_NeverInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_stale_never = /** @type {((inputs?: System_Conn_Stale_NeverInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_Stale_NeverInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_stale_never(inputs)
	return __en.system_conn_stale_never(inputs)
});
/**
* | output |
* | --- |
* | "Connection" |
*
* @param {System_Conn_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_conn_title = /** @type {((inputs?: System_Conn_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Conn_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_conn_title(inputs)
	return __en.system_conn_title(inputs)
});
/**
* | output |
* | --- |
* | "Clear logs" |
*
* @param {System_Diag_Clear_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_clear_aria = /** @type {((inputs?: System_Diag_Clear_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Clear_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_clear_aria(inputs)
	return __en.system_diag_clear_aria(inputs)
});
/**
* | output |
* | --- |
* | "Clear current host logs" |
*
* @param {System_Diag_Clear_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_clear_tip = /** @type {((inputs?: System_Diag_Clear_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Clear_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_clear_tip(inputs)
	return __en.system_diag_clear_tip(inputs)
});
/**
* | output |
* | --- |
* | "Logs copied to clipboard" |
*
* @param {System_Diag_CopiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_copied = /** @type {((inputs?: System_Diag_CopiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_CopiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_copied(inputs)
	return __en.system_diag_copied(inputs)
});
/**
* | output |
* | --- |
* | "{count} entries{warns} · newest first" |
*
* @param {System_Diag_DescInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_desc = /** @type {((inputs: System_Diag_DescInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_DescInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_desc(inputs)
	return __en.system_diag_desc(inputs)
});
/**
* | output |
* | --- |
* | "No logs yet" |
*
* @param {System_Diag_Desc_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_desc_empty = /** @type {((inputs?: System_Diag_Desc_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Desc_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_desc_empty(inputs)
	return __en.system_diag_desc_empty(inputs)
});
/**
* | output |
* | --- |
* | "· {count} warning(s)" |
*
* @param {System_Diag_Desc_WarnsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_desc_warns = /** @type {((inputs: System_Diag_Desc_WarnsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Desc_WarnsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_desc_warns(inputs)
	return __en.system_diag_desc_warns(inputs)
});
/**
* | output |
* | --- |
* | "Failed to export logs" |
*
* @param {System_Diag_Export_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_export_failed = /** @type {((inputs?: System_Diag_Export_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Export_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_export_failed(inputs)
	return __en.system_diag_export_failed(inputs)
});
/**
* | output |
* | --- |
* | "Export failed: {detail}" |
*
* @param {System_Diag_Export_Failed_DetailInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_export_failed_detail = /** @type {((inputs: System_Diag_Export_Failed_DetailInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Export_Failed_DetailInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_export_failed_detail(inputs)
	return __en.system_diag_export_failed_detail(inputs)
});
/**
* | output |
* | --- |
* | "Logs exported to {path}" |
*
* @param {System_Diag_ExportedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_exported = /** @type {((inputs: System_Diag_ExportedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_ExportedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_exported(inputs)
	return __en.system_diag_exported(inputs)
});
/**
* | output |
* | --- |
* | "Logs exported ({name})" |
*
* @param {System_Diag_Exported_NameInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_exported_name = /** @type {((inputs: System_Diag_Exported_NameInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Exported_NameInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_exported_name(inputs)
	return __en.system_diag_exported_name(inputs)
});
/**
* | output |
* | --- |
* | "Refresh logs" |
*
* @param {System_Diag_Refresh_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_refresh_aria = /** @type {((inputs?: System_Diag_Refresh_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_Refresh_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_refresh_aria(inputs)
	return __en.system_diag_refresh_aria(inputs)
});
/**
* | output |
* | --- |
* | "Diagnostics" |
*
* @param {System_Diag_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_diag_title = /** @type {((inputs?: System_Diag_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Diag_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_diag_title(inputs)
	return __en.system_diag_title(inputs)
});
/**
* | output |
* | --- |
* | "Policy paths · {count} models" |
*
* @param {System_Env_Desc_CountsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_desc_counts = /** @type {((inputs: System_Env_Desc_CountsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Desc_CountsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_desc_counts(inputs)
	return __en.system_env_desc_counts(inputs)
});
/**
* | output |
* | --- |
* | "Policy paths & model catalog" |
*
* @param {System_Env_Desc_DefaultInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_desc_default = /** @type {((inputs?: System_Env_Desc_DefaultInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Desc_DefaultInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_desc_default(inputs)
	return __en.system_env_desc_default(inputs)
});
/**
* | output |
* | --- |
* | "Global policy path copied" |
*
* @param {System_Env_Global_CopiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_global_copied = /** @type {((inputs?: System_Env_Global_CopiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Global_CopiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_global_copied(inputs)
	return __en.system_env_global_copied(inputs)
});
/**
* | output |
* | --- |
* | "Copy global policy path" |
*
* @param {System_Env_Global_Copy_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_global_copy_aria = /** @type {((inputs?: System_Env_Global_Copy_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Global_Copy_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_global_copy_aria(inputs)
	return __en.system_env_global_copy_aria(inputs)
});
/**
* | output |
* | --- |
* | "Unset (built-in default)" |
*
* @param {System_Env_Global_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_global_empty = /** @type {((inputs?: System_Env_Global_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Global_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_global_empty(inputs)
	return __en.system_env_global_empty(inputs)
});
/**
* | output |
* | --- |
* | "Global policy" |
*
* @param {System_Env_Global_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_global_label = /** @type {((inputs?: System_Env_Global_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Global_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_global_label(inputs)
	return __en.system_env_global_label(inputs)
});
/**
* | output |
* | --- |
* | "Last fetched" |
*
* @param {System_Env_Last_FetchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_last_fetch = /** @type {((inputs?: System_Env_Last_FetchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Last_FetchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_last_fetch(inputs)
	return __en.system_env_last_fetch(inputs)
});
/**
* | output |
* | --- |
* | "{count}" |
*
* @param {System_Env_Model_CountInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_model_count = /** @type {((inputs: System_Env_Model_CountInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Model_CountInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_model_count(inputs)
	return __en.system_env_model_count(inputs)
});
/**
* | output |
* | --- |
* | "Models" |
*
* @param {System_Env_Model_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_model_label = /** @type {((inputs?: System_Env_Model_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Model_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_model_label(inputs)
	return __en.system_env_model_label(inputs)
});
/**
* | output |
* | --- |
* | "Repo policy path copied" |
*
* @param {System_Env_Repo_CopiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_repo_copied = /** @type {((inputs?: System_Env_Repo_CopiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Repo_CopiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_repo_copied(inputs)
	return __en.system_env_repo_copied(inputs)
});
/**
* | output |
* | --- |
* | "Copy repo policy path" |
*
* @param {System_Env_Repo_Copy_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_repo_copy_aria = /** @type {((inputs?: System_Env_Repo_Copy_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Repo_Copy_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_repo_copy_aria(inputs)
	return __en.system_env_repo_copy_aria(inputs)
});
/**
* | output |
* | --- |
* | "No override" |
*
* @param {System_Env_Repo_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_repo_empty = /** @type {((inputs?: System_Env_Repo_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Repo_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_repo_empty(inputs)
	return __en.system_env_repo_empty(inputs)
});
/**
* | output |
* | --- |
* | "Repo override" |
*
* @param {System_Env_Repo_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_repo_label = /** @type {((inputs?: System_Env_Repo_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Repo_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_repo_label(inputs)
	return __en.system_env_repo_label(inputs)
});
/**
* | output |
* | --- |
* | "Environment" |
*
* @param {System_Env_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_title = /** @type {((inputs?: System_Env_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_title(inputs)
	return __en.system_env_title(inputs)
});
/**
* | output |
* | --- |
* | "{count}" |
*
* @param {System_Env_Warnings_CountInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_warnings_count = /** @type {((inputs: System_Env_Warnings_CountInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Warnings_CountInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_warnings_count(inputs)
	return __en.system_env_warnings_count(inputs)
});
/**
* | output |
* | --- |
* | "Warnings" |
*
* @param {System_Env_Warnings_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_env_warnings_label = /** @type {((inputs?: System_Env_Warnings_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Env_Warnings_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_env_warnings_label(inputs)
	return __en.system_env_warnings_label(inputs)
});
/**
* | output |
* | --- |
* | "Follow Orca active host" |
*
* @param {System_Follow_WorkspaceInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_follow_workspace = /** @type {((inputs?: System_Follow_WorkspaceInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Follow_WorkspaceInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_follow_workspace(inputs)
	return __en.system_follow_workspace(inputs)
});
/**
* | output |
* | --- |
* | "CLI missing" |
*
* @param {System_Footer_Cli_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_footer_cli_missing = /** @type {((inputs?: System_Footer_Cli_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Footer_Cli_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_footer_cli_missing(inputs)
	return __en.system_footer_cli_missing(inputs)
});
/**
* | output |
* | --- |
* | "Install CLI v{version}" |
*
* @param {System_Footer_Install_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_footer_install_tip = /** @type {((inputs: System_Footer_Install_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Footer_Install_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_footer_install_tip(inputs)
	return __en.system_footer_install_tip(inputs)
});
/**
* | output |
* | --- |
* | "Plugin v{plugin} · CLI v{cli}" |
*
* @param {System_Footer_Plugin_CliInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_footer_plugin_cli = /** @type {((inputs: System_Footer_Plugin_CliInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Footer_Plugin_CliInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_footer_plugin_cli(inputs)
	return __en.system_footer_plugin_cli(inputs)
});
/**
* | output |
* | --- |
* | "Upgrade CLI to v{version}" |
*
* @param {System_Footer_Upgrade_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_footer_upgrade_tip = /** @type {((inputs: System_Footer_Upgrade_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Footer_Upgrade_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_footer_upgrade_tip(inputs)
	return __en.system_footer_upgrade_tip(inputs)
});
/**
* | output |
* | --- |
* | "Install CLI" |
*
* @param {System_Install_CliInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_install_cli = /** @type {((inputs?: System_Install_CliInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Install_CliInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_install_cli(inputs)
	return __en.system_install_cli(inputs)
});
/**
* | output |
* | --- |
* | "Path" |
*
* @param {System_Path_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_path_label = /** @type {((inputs?: System_Path_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Path_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_path_label(inputs)
	return __en.system_path_label(inputs)
});
/**
* | output |
* | --- |
* | "Plugin" |
*
* @param {System_Plugin_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_plugin_label = /** @type {((inputs?: System_Plugin_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Plugin_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_plugin_label(inputs)
	return __en.system_plugin_label(inputs)
});
/**
* | output |
* | --- |
* | "Reinstall CLI" |
*
* @param {System_Reinstall_CliInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_reinstall_cli = /** @type {((inputs?: System_Reinstall_CliInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Reinstall_CliInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_reinstall_cli(inputs)
	return __en.system_reinstall_cli(inputs)
});
/**
* | output |
* | --- |
* | "Reinstalling…" |
*
* @param {System_ReinstallingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_reinstalling = /** @type {((inputs?: System_ReinstallingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_ReinstallingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_reinstalling(inputs)
	return __en.system_reinstalling(inputs)
});
/**
* | output |
* | --- |
* | "Upgrade command copied" |
*
* @param {System_Upgrade_Cmd_CopiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_upgrade_cmd_copied = /** @type {((inputs?: System_Upgrade_Cmd_CopiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Upgrade_Cmd_CopiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_upgrade_cmd_copied(inputs)
	return __en.system_upgrade_cmd_copied(inputs)
});
/**
* | output |
* | --- |
* | "Copy upgrade command" |
*
* @param {System_Upgrade_Cmd_Copy_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_upgrade_cmd_copy_aria = /** @type {((inputs?: System_Upgrade_Cmd_Copy_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Upgrade_Cmd_Copy_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_upgrade_cmd_copy_aria(inputs)
	return __en.system_upgrade_cmd_copy_aria(inputs)
});
/**
* | output |
* | --- |
* | "Upgrade to v{version}" |
*
* @param {System_Upgrade_ToInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_upgrade_to = /** @type {((inputs: System_Upgrade_ToInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Upgrade_ToInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_upgrade_to(inputs)
	return __en.system_upgrade_to(inputs)
});
/**
* | output |
* | --- |
* | "Version" |
*
* @param {System_Version_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const system_version_title = /** @type {((inputs?: System_Version_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<System_Version_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.system_version_title(inputs)
	return __en.system_version_title(inputs)
});
/**
* | output |
* | --- |
* | "{count} tip(s)" |
*
* @param {Timeline_Advisories_CountInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_advisories_count = /** @type {((inputs: Timeline_Advisories_CountInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Advisories_CountInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_advisories_count(inputs)
	return __en.timeline_advisories_count(inputs)
});
/**
* | output |
* | --- |
* | "All passed" |
*
* @param {Timeline_All_PassInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_all_pass = /** @type {((inputs?: Timeline_All_PassInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_All_PassInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_all_pass(inputs)
	return __en.timeline_all_pass(inputs)
});
/**
* | output |
* | --- |
* | "{step} · {state} · {open} left" |
*
* @param {Timeline_Brief_OpenInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_brief_open = /** @type {((inputs: Timeline_Brief_OpenInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Brief_OpenInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_brief_open(inputs)
	return __en.timeline_brief_open(inputs)
});
/**
* | output |
* | --- |
* | "Pass · {count} fixed" |
*
* @param {Timeline_Brief_Pass_FixedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_brief_pass_fixed = /** @type {((inputs: Timeline_Brief_Pass_FixedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Brief_Pass_FixedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_brief_pass_fixed(inputs)
	return __en.timeline_brief_pass_fixed(inputs)
});
/**
* | output |
* | --- |
* | "{step} · Running" |
*
* @param {Timeline_Brief_RunningInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_brief_running = /** @type {((inputs: Timeline_Brief_RunningInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Brief_RunningInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_brief_running(inputs)
	return __en.timeline_brief_running(inputs)
});
/**
* | output |
* | --- |
* | "{step} · {state}" |
*
* @param {Timeline_Brief_StateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_brief_state = /** @type {((inputs: Timeline_Brief_StateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Brief_StateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_brief_state(inputs)
	return __en.timeline_brief_state(inputs)
});
/**
* | output |
* | --- |
* | "Open terminal" |
*
* @param {Timeline_Btn_OpenInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_btn_open = /** @type {((inputs?: Timeline_Btn_OpenInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Btn_OpenInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_btn_open(inputs)
	return __en.timeline_btn_open(inputs)
});
/**
* | output |
* | --- |
* | "Opening…" |
*
* @param {Timeline_Btn_OpeningInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_btn_opening = /** @type {((inputs?: Timeline_Btn_OpeningInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Btn_OpeningInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_btn_opening(inputs)
	return __en.timeline_btn_opening(inputs)
});
/**
* | output |
* | --- |
* | "Resume · restarts agent" |
*
* @param {Timeline_Btn_ResumeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_btn_resume = /** @type {((inputs?: Timeline_Btn_ResumeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Btn_ResumeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_btn_resume(inputs)
	return __en.timeline_btn_resume(inputs)
});
/**
* | output |
* | --- |
* | "Resuming…" |
*
* @param {Timeline_Btn_ResumingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_btn_resuming = /** @type {((inputs?: Timeline_Btn_ResumingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Btn_ResumingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_btn_resuming(inputs)
	return __en.timeline_btn_resuming(inputs)
});
/**
* | output |
* | --- |
* | "{count} blocked" |
*
* @param {Timeline_Count_BlockedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_count_blocked = /** @type {((inputs: Timeline_Count_BlockedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Count_BlockedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_count_blocked(inputs)
	return __en.timeline_count_blocked(inputs)
});
/**
* | output |
* | --- |
* | "{count} human" |
*
* @param {Timeline_Count_HumanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_count_human = /** @type {((inputs: Timeline_Count_HumanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Count_HumanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_count_human(inputs)
	return __en.timeline_count_human(inputs)
});
/**
* | output |
* | --- |
* | "{count} passed" |
*
* @param {Timeline_Count_PassedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_count_passed = /** @type {((inputs: Timeline_Count_PassedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Count_PassedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_count_passed(inputs)
	return __en.timeline_count_passed(inputs)
});
/**
* | output |
* | --- |
* | "{count} running" |
*
* @param {Timeline_Count_RunningInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_count_running = /** @type {((inputs: Timeline_Count_RunningInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Count_RunningInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_count_running(inputs)
	return __en.timeline_count_running(inputs)
});
/**
* | output |
* | --- |
* | "vs base" |
*
* @param {Timeline_Diff_BranchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_diff_branch = /** @type {((inputs?: Timeline_Diff_BranchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Diff_BranchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_diff_branch(inputs)
	return __en.timeline_diff_branch(inputs)
});
/**
* | output |
* | --- |
* | "Working tree clean" |
*
* @param {Timeline_Diff_CleanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_diff_clean = /** @type {((inputs?: Timeline_Diff_CleanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Diff_CleanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_diff_clean(inputs)
	return __en.timeline_diff_clean(inputs)
});
/**
* | output |
* | --- |
* | "{scope} · {files} file(s) ·" |
*
* @param {Timeline_Diff_FilesInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_diff_files = /** @type {((inputs: Timeline_Diff_FilesInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Diff_FilesInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_diff_files(inputs)
	return __en.timeline_diff_files(inputs)
});
/**
* | output |
* | --- |
* | "Diff" |
*
* @param {Timeline_Diff_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_diff_label = /** @type {((inputs?: Timeline_Diff_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Diff_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_diff_label(inputs)
	return __en.timeline_diff_label(inputs)
});
/**
* | output |
* | --- |
* | "Uncommitted" |
*
* @param {Timeline_Diff_WorkingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_diff_working = /** @type {((inputs?: Timeline_Diff_WorkingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Diff_WorkingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_diff_working(inputs)
	return __en.timeline_diff_working(inputs)
});
/**
* | output |
* | --- |
* | "Dispute: {text}" |
*
* @param {Timeline_Dispute_PrefixInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_dispute_prefix = /** @type {((inputs: Timeline_Dispute_PrefixInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Dispute_PrefixInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_dispute_prefix(inputs)
	return __en.timeline_dispute_prefix(inputs)
});
/**
* | output |
* | --- |
* | "Before schema or protocol edits, run" |
*
* @param {Timeline_Empty_Hint_PlanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_empty_hint_plan = /** @type {((inputs?: Timeline_Empty_Hint_PlanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Empty_Hint_PlanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_empty_hint_plan(inputs)
	return __en.timeline_empty_hint_plan(inputs)
});
/**
* | output |
* | --- |
* | "Next push requires human review" |
*
* @param {Timeline_Empty_Preview_HumanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_empty_preview_human = /** @type {((inputs?: Timeline_Empty_Preview_HumanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Empty_Preview_HumanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_empty_preview_human(inputs)
	return __en.timeline_empty_preview_human(inputs)
});
/**
* | output |
* | --- |
* | "Preview for current diff" |
*
* @param {Timeline_Empty_Preview_LabelInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_empty_preview_label = /** @type {((inputs?: Timeline_Empty_Preview_LabelInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Empty_Preview_LabelInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_empty_preview_label(inputs)
	return __en.timeline_empty_preview_label(inputs)
});
/**
* | output |
* | --- |
* | "Next push triggers code review" |
*
* @param {Timeline_Empty_Preview_ReviewInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_empty_preview_review = /** @type {((inputs?: Timeline_Empty_Preview_ReviewInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Empty_Preview_ReviewInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_empty_preview_review(inputs)
	return __en.timeline_empty_preview_review(inputs)
});
/**
* | output |
* | --- |
* | "Next push skips code review" |
*
* @param {Timeline_Empty_Preview_SkipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_empty_preview_skip = /** @type {((inputs?: Timeline_Empty_Preview_SkipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Empty_Preview_SkipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_empty_preview_skip(inputs)
	return __en.timeline_empty_preview_skip(inputs)
});
/**
* | output |
* | --- |
* | "No gate runs yet" |
*
* @param {Timeline_Empty_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_empty_title = /** @type {((inputs?: Timeline_Empty_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Empty_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_empty_title(inputs)
	return __en.timeline_empty_title(inputs)
});
/**
* | output |
* | --- |
* | "Note" |
*
* @param {Timeline_Finding_AdvisoryInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_finding_advisory = /** @type {((inputs?: Timeline_Finding_AdvisoryInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Finding_AdvisoryInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_finding_advisory(inputs)
	return __en.timeline_finding_advisory(inputs)
});
/**
* | output |
* | --- |
* | "Overruled" |
*
* @param {Timeline_Finding_OverruledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_finding_overruled = /** @type {((inputs?: Timeline_Finding_OverruledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Finding_OverruledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_finding_overruled(inputs)
	return __en.timeline_finding_overruled(inputs)
});
/**
* | output |
* | --- |
* | "Fixed R{round}" |
*
* @param {Timeline_Finding_Resolved_RoundInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_finding_resolved_round = /** @type {((inputs: Timeline_Finding_Resolved_RoundInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Finding_Resolved_RoundInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_finding_resolved_round(inputs)
	return __en.timeline_finding_resolved_round(inputs)
});
/**
* | output |
* | --- |
* | "Upheld" |
*
* @param {Timeline_Finding_UpheldInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_finding_upheld = /** @type {((inputs?: Timeline_Finding_UpheldInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Finding_UpheldInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_finding_upheld(inputs)
	return __en.timeline_finding_upheld(inputs)
});
/**
* | output |
* | --- |
* | "Fixed" |
*
* @param {Timeline_Fixed_BadgeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_fixed_badge = /** @type {((inputs?: Timeline_Fixed_BadgeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Fixed_BadgeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_fixed_badge(inputs)
	return __en.timeline_fixed_badge(inputs)
});
/**
* | output |
* | --- |
* | "Verified {count} fix(es) this round" |
*
* @param {Timeline_Fixed_HeadingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_fixed_heading = /** @type {((inputs: Timeline_Fixed_HeadingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Fixed_HeadingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_fixed_heading(inputs)
	return __en.timeline_fixed_heading(inputs)
});
/**
* | output |
* | --- |
* | "No gate runs on this host yet." |
*
* @param {Timeline_Host_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_host_empty = /** @type {((inputs?: Timeline_Host_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Host_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_host_empty(inputs)
	return __en.timeline_host_empty(inputs)
});
/**
* | output |
* | --- |
* | "{projects} project(s) · {worktrees} worktree(s)" |
*
* @param {Timeline_Host_SubtitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_host_subtitle = /** @type {((inputs: Timeline_Host_SubtitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Host_SubtitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_host_subtitle(inputs)
	return __en.timeline_host_subtitle(inputs)
});
/**
* | output |
* | --- |
* | "No blockers · {count} tip(s)" |
*
* @param {Timeline_Inline_AdvisoriesInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_inline_advisories = /** @type {((inputs: Timeline_Inline_AdvisoriesInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Inline_AdvisoriesInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_inline_advisories(inputs)
	return __en.timeline_inline_advisories(inputs)
});
/**
* | output |
* | --- |
* | "{count} fixed" |
*
* @param {Timeline_Inline_All_FixedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_inline_all_fixed = /** @type {((inputs: Timeline_Inline_All_FixedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Inline_All_FixedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_inline_all_fixed(inputs)
	return __en.timeline_inline_all_fixed(inputs)
});
/**
* | output |
* | --- |
* | "{open} left" |
*
* @param {Timeline_Inline_OpenInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_inline_open = /** @type {((inputs: Timeline_Inline_OpenInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Inline_OpenInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_inline_open(inputs)
	return __en.timeline_inline_open(inputs)
});
/**
* | output |
* | --- |
* | "{open} left · {resolved} fixed" |
*
* @param {Timeline_Inline_Open_FixedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_inline_open_fixed = /** @type {((inputs: Timeline_Inline_Open_FixedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Inline_Open_FixedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_inline_open_fixed(inputs)
	return __en.timeline_inline_open_fixed(inputs)
});
/**
* | output |
* | --- |
* | "Project {name}" |
*
* @param {Timeline_List_Project_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_list_project_aria = /** @type {((inputs: Timeline_List_Project_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_List_Project_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_list_project_aria(inputs)
	return __en.timeline_list_project_aria(inputs)
});
/**
* | output |
* | --- |
* | "Step {label}" |
*
* @param {Timeline_List_Step_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_list_step_aria = /** @type {((inputs: Timeline_List_Step_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_List_Step_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_list_step_aria(inputs)
	return __en.timeline_list_step_aria(inputs)
});
/**
* | output |
* | --- |
* | "Worktree {name}" |
*
* @param {Timeline_List_Worktree_AriaInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_list_worktree_aria = /** @type {((inputs: Timeline_List_Worktree_AriaInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_List_Worktree_AriaInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_list_worktree_aria(inputs)
	return __en.timeline_list_worktree_aria(inputs)
});
/**
* | output |
* | --- |
* | "Open {loc} (line {line}) in editor" |
*
* @param {Timeline_Open_File_Line_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_open_file_line_tip = /** @type {((inputs: Timeline_Open_File_Line_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Open_File_Line_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_open_file_line_tip(inputs)
	return __en.timeline_open_file_line_tip(inputs)
});
/**
* | output |
* | --- |
* | "Open {loc} in editor" |
*
* @param {Timeline_Open_File_TipInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_open_file_tip = /** @type {((inputs: Timeline_Open_File_TipInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Open_File_TipInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_open_file_tip(inputs)
	return __en.timeline_open_file_tip(inputs)
});
/**
* | output |
* | --- |
* | "{short} Block" |
*
* @param {Timeline_Pill_BlockInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_pill_block = /** @type {((inputs: Timeline_Pill_BlockInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Pill_BlockInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_pill_block(inputs)
	return __en.timeline_pill_block(inputs)
});
/**
* | output |
* | --- |
* | "{short} {count} blk" |
*
* @param {Timeline_Pill_Block_CountInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_pill_block_count = /** @type {((inputs: Timeline_Pill_Block_CountInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Pill_Block_CountInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_pill_block_count(inputs)
	return __en.timeline_pill_block_count(inputs)
});
/**
* | output |
* | --- |
* | "No gate runs in this project yet." |
*
* @param {Timeline_Project_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_project_empty = /** @type {((inputs?: Timeline_Project_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Project_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_project_empty(inputs)
	return __en.timeline_project_empty(inputs)
});
/**
* | output |
* | --- |
* | "{count} worktree(s) · today" |
*
* @param {Timeline_Project_SubtitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_project_subtitle = /** @type {((inputs: Timeline_Project_SubtitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Project_SubtitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_project_subtitle(inputs)
	return __en.timeline_project_subtitle(inputs)
});
/**
* | output |
* | --- |
* | "Rule #{index}" |
*
* @param {Timeline_Rule_IndexInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_rule_index = /** @type {((inputs: Timeline_Rule_IndexInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Rule_IndexInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_rule_index(inputs)
	return __en.timeline_rule_index(inputs)
});
/**
* | output |
* | --- |
* | "Ruling: {text}" |
*
* @param {Timeline_Ruling_PrefixInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_ruling_prefix = /** @type {((inputs: Timeline_Ruling_PrefixInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Ruling_PrefixInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_ruling_prefix(inputs)
	return __en.timeline_ruling_prefix(inputs)
});
/**
* | output |
* | --- |
* | "High" |
*
* @param {Timeline_Sev_BlockerInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_sev_blocker = /** @type {((inputs?: Timeline_Sev_BlockerInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Sev_BlockerInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_sev_blocker(inputs)
	return __en.timeline_sev_blocker(inputs)
});
/**
* | output |
* | --- |
* | "Med" |
*
* @param {Timeline_Sev_MajorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_sev_major = /** @type {((inputs?: Timeline_Sev_MajorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Sev_MajorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_sev_major(inputs)
	return __en.timeline_sev_major(inputs)
});
/**
* | output |
* | --- |
* | "Low" |
*
* @param {Timeline_Sev_MinorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_sev_minor = /** @type {((inputs?: Timeline_Sev_MinorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Sev_MinorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_sev_minor(inputs)
	return __en.timeline_sev_minor(inputs)
});
/**
* | output |
* | --- |
* | "Loading pipeline steps" |
*
* @param {Timeline_Skeleton_StepsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_skeleton_steps = /** @type {((inputs?: Timeline_Skeleton_StepsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Skeleton_StepsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_skeleton_steps(inputs)
	return __en.timeline_skeleton_steps(inputs)
});
/**
* | output |
* | --- |
* | "Loading gate timeline" |
*
* @param {Timeline_Skeleton_TitleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_skeleton_title = /** @type {((inputs?: Timeline_Skeleton_TitleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Skeleton_TitleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_skeleton_title(inputs)
	return __en.timeline_skeleton_title(inputs)
});
/**
* | output |
* | --- |
* | "{count} fixed" |
*
* @param {Timeline_Snippet_FixedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_snippet_fixed = /** @type {((inputs: Timeline_Snippet_FixedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Snippet_FixedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_snippet_fixed(inputs)
	return __en.timeline_snippet_fixed(inputs)
});
/**
* | output |
* | --- |
* | "{resolved} fixed · {raised} found" |
*
* @param {Timeline_Snippet_Fixed_FoundInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_snippet_fixed_found = /** @type {((inputs: Timeline_Snippet_Fixed_FoundInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Snippet_Fixed_FoundInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_snippet_fixed_found(inputs)
	return __en.timeline_snippet_fixed_found(inputs)
});
/**
* | output |
* | --- |
* | "{count} found" |
*
* @param {Timeline_Snippet_FoundInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_snippet_found = /** @type {((inputs: Timeline_Snippet_FoundInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Snippet_FoundInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_snippet_found(inputs)
	return __en.timeline_snippet_found(inputs)
});
/**
* | output |
* | --- |
* | "Host offline · no prior successful sync" |
*
* @param {Timeline_Stale_NeverInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_stale_never = /** @type {((inputs?: Timeline_Stale_NeverInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Stale_NeverInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_stale_never(inputs)
	return __en.timeline_stale_never(inputs)
});
/**
* | output |
* | --- |
* | "Stale · last OK {clock}" |
*
* @param {Timeline_Stale_PriorInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_stale_prior = /** @type {((inputs: Timeline_Stale_PriorInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Stale_PriorInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_stale_prior(inputs)
	return __en.timeline_stale_prior(inputs)
});
/**
* | output |
* | --- |
* | "Issues" |
*
* @param {Timeline_Totals_IssuesInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_issues = /** @type {((inputs?: Timeline_Totals_IssuesInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_IssuesInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_issues(inputs)
	return __en.timeline_totals_issues(inputs)
});
/**
* | output |
* | --- |
* | "Clean" |
*
* @param {Timeline_Totals_Issues_CleanInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_issues_clean = /** @type {((inputs?: Timeline_Totals_Issues_CleanInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_Issues_CleanInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_issues_clean(inputs)
	return __en.timeline_totals_issues_clean(inputs)
});
/**
* | output |
* | --- |
* | "{count} fixed" |
*
* @param {Timeline_Totals_Issues_FixedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_issues_fixed = /** @type {((inputs: Timeline_Totals_Issues_FixedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_Issues_FixedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_issues_fixed(inputs)
	return __en.timeline_totals_issues_fixed(inputs)
});
/**
* | output |
* | --- |
* | "{count} left" |
*
* @param {Timeline_Totals_Issues_LeftInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_issues_left = /** @type {((inputs: Timeline_Totals_Issues_LeftInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_Issues_LeftInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_issues_left(inputs)
	return __en.timeline_totals_issues_left(inputs)
});
/**
* | output |
* | --- |
* | "{count} left ·" |
*
* @param {Timeline_Totals_Issues_Left_SepInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_issues_left_sep = /** @type {((inputs: Timeline_Totals_Issues_Left_SepInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_Issues_Left_SepInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_issues_left_sep(inputs)
	return __en.timeline_totals_issues_left_sep(inputs)
});
/**
* | output |
* | --- |
* | "· {count} tip(s)" |
*
* @param {Timeline_Totals_Issues_TipsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_issues_tips = /** @type {((inputs: Timeline_Totals_Issues_TipsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_Issues_TipsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_issues_tips(inputs)
	return __en.timeline_totals_issues_tips(inputs)
});
/**
* | output |
* | --- |
* | "Time" |
*
* @param {Timeline_Totals_TimeInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_time = /** @type {((inputs?: Timeline_Totals_TimeInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_TimeInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_time(inputs)
	return __en.timeline_totals_time(inputs)
});
/**
* | output |
* | --- |
* | "Tokens" |
*
* @param {Timeline_Totals_TokensInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_totals_tokens = /** @type {((inputs?: Timeline_Totals_TokensInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Totals_TokensInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_totals_tokens(inputs)
	return __en.timeline_totals_tokens(inputs)
});
/**
* | output |
* | --- |
* | "Trigger: {text}" |
*
* @param {Timeline_Trigger_PrefixInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_trigger_prefix = /** @type {((inputs: Timeline_Trigger_PrefixInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_Trigger_PrefixInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_trigger_prefix(inputs)
	return __en.timeline_trigger_prefix(inputs)
});
/**
* | output |
* | --- |
* | "Ungrouped" |
*
* @param {Timeline_UngroupedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const timeline_ungrouped = /** @type {((inputs?: Timeline_UngroupedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Timeline_UngroupedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.timeline_ungrouped(inputs)
	return __en.timeline_ungrouped(inputs)
});
/**
* | output |
* | --- |
* | "Update check failed: {error}" |
*
* @param {Worker_Cli_Check_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_check_failed = /** @type {((inputs: Worker_Cli_Check_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_Check_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_check_failed(inputs)
	return __en.worker_cli_check_failed(inputs)
});
/**
* | output |
* | --- |
* | "Bundled CLI v{plugin}; CLI not installed on this host" |
*
* @param {Worker_Cli_Check_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_check_missing = /** @type {((inputs: Worker_Cli_Check_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_Check_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_check_missing(inputs)
	return __en.worker_cli_check_missing(inputs)
});
/**
* | output |
* | --- |
* | "New version v{latest} available (plugin v{plugin}); update the plugin in Orca Plugins UI then sync CLI" |
*
* @param {Worker_Cli_Check_NewerInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_check_newer = /** @type {((inputs: Worker_Cli_Check_NewerInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_Check_NewerInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_check_newer(inputs)
	return __en.worker_cli_check_newer(inputs)
});
/**
* | output |
* | --- |
* | "Bundled CLI v{plugin} available to sync (current v{current})" |
*
* @param {Worker_Cli_Check_SyncInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_check_sync = /** @type {((inputs: Worker_Cli_Check_SyncInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_Check_SyncInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_check_sync(inputs)
	return __en.worker_cli_check_sync(inputs)
});
/**
* | output |
* | --- |
* | "Up to date (v{version})" |
*
* @param {Worker_Cli_Check_Up_To_DateInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_check_up_to_date = /** @type {((inputs: Worker_Cli_Check_Up_To_DateInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_Check_Up_To_DateInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_check_up_to_date(inputs)
	return __en.worker_cli_check_up_to_date(inputs)
});
/**
* | output |
* | --- |
* | "Local CLI install failed" |
*
* @param {Worker_Cli_Install_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_install_failed = /** @type {((inputs?: Worker_Cli_Install_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_Install_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_install_failed(inputs)
	return __en.worker_cli_install_failed(inputs)
});
/**
* | output |
* | --- |
* | "Preserved existing non-plugin CLI ({path})" |
*
* @param {Worker_Cli_PreservedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_preserved = /** @type {((inputs: Worker_Cli_PreservedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_PreservedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_preserved(inputs)
	return __en.worker_cli_preserved(inputs)
});
/**
* | output |
* | --- |
* | "Local CLI ready ({path})" |
*
* @param {Worker_Cli_ReadyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_cli_ready = /** @type {((inputs: Worker_Cli_ReadyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Cli_ReadyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_cli_ready(inputs)
	return __en.worker_cli_ready(inputs)
});
/**
* | output |
* | --- |
* | "Codex hook explicitly disabled (not auto-enabled): {key}" |
*
* @param {Worker_Codex_Trust_DisabledInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_disabled = /** @type {((inputs: Worker_Codex_Trust_DisabledInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_DisabledInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_disabled(inputs)
	return __en.worker_codex_trust_disabled(inputs)
});
/**
* | output |
* | --- |
* | "Codex hooks auto-trusted{path}" |
*
* @param {Worker_Codex_Trust_GrantedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_granted = /** @type {((inputs: Worker_Codex_Trust_GrantedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_GrantedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_granted(inputs)
	return __en.worker_codex_trust_granted(inputs)
});
/**
* | output |
* | --- |
* | "written but unconfirmed: {key}" |
*
* @param {Worker_Codex_Trust_Persisted_OnlyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_persisted_only = /** @type {((inputs: Worker_Codex_Trust_Persisted_OnlyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_Persisted_OnlyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_persisted_only(inputs)
	return __en.worker_codex_trust_persisted_only(inputs)
});
/**
* | output |
* | --- |
* | "re-check failed" |
*
* @param {Worker_Codex_Trust_Recheck_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_recheck_failed = /** @type {((inputs?: Worker_Codex_Trust_Recheck_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_Recheck_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_recheck_failed(inputs)
	return __en.worker_codex_trust_recheck_failed(inputs)
});
/**
* | output |
* | --- |
* | "Codex auto-trust skipped ({reason}); run /hooks in Codex to confirm trust" |
*
* @param {Worker_Codex_Trust_SkippedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_skipped = /** @type {((inputs: Worker_Codex_Trust_SkippedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_SkippedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_skipped(inputs)
	return __en.worker_codex_trust_skipped(inputs)
});
/**
* | output |
* | --- |
* | "Codex hooks already trusted" |
*
* @param {Worker_Codex_Trust_UnchangedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_unchanged = /** @type {((inputs?: Worker_Codex_Trust_UnchangedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_UnchangedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_unchanged(inputs)
	return __en.worker_codex_trust_unchanged(inputs)
});
/**
* | output |
* | --- |
* | "Codex auto-trust unconfirmed ({reason}); run /hooks in Codex to inspect" |
*
* @param {Worker_Codex_Trust_UnconfirmedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_unconfirmed = /** @type {((inputs: Worker_Codex_Trust_UnconfirmedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_UnconfirmedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_unconfirmed(inputs)
	return __en.worker_codex_trust_unconfirmed(inputs)
});
/**
* | output |
* | --- |
* | "unknown reason" |
*
* @param {Worker_Codex_Trust_Unknown_ReasonInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_unknown_reason = /** @type {((inputs?: Worker_Codex_Trust_Unknown_ReasonInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_Unknown_ReasonInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_unknown_reason(inputs)
	return __en.worker_codex_trust_unknown_reason(inputs)
});
/**
* | output |
* | --- |
* | "unconfirmed: {key}" |
*
* @param {Worker_Codex_Trust_UnresolvedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_codex_trust_unresolved = /** @type {((inputs: Worker_Codex_Trust_UnresolvedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Codex_Trust_UnresolvedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_codex_trust_unresolved(inputs)
	return __en.worker_codex_trust_unresolved(inputs)
});
/**
* | output |
* | --- |
* | "Config patch is empty." |
*
* @param {Worker_Config_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_empty = /** @type {((inputs?: Worker_Config_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_empty(inputs)
	return __en.worker_config_empty(inputs)
});
/**
* | output |
* | --- |
* | "Select a repository worktree first." |
*
* @param {Worker_Config_Missing_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_missing_repo = /** @type {((inputs?: Worker_Config_Missing_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Missing_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_missing_repo(inputs)
	return __en.worker_config_missing_repo(inputs)
});
/**
* | output |
* | --- |
* | "Select a repository worktree before saving config." |
*
* @param {Worker_Config_Missing_Repo_SaveInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_missing_repo_save = /** @type {((inputs?: Worker_Config_Missing_Repo_SaveInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Missing_Repo_SaveInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_missing_repo_save(inputs)
	return __en.worker_config_missing_repo_save(inputs)
});
/**
* | output |
* | --- |
* | "No fields specified to promote to global default." |
*
* @param {Worker_Config_Promote_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_promote_empty = /** @type {((inputs?: Worker_Config_Promote_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Promote_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_promote_empty(inputs)
	return __en.worker_config_promote_empty(inputs)
});
/**
* | output |
* | --- |
* | "Failed to promote to global default" |
*
* @param {Worker_Config_Promote_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_promote_failed = /** @type {((inputs?: Worker_Config_Promote_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Promote_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_promote_failed(inputs)
	return __en.worker_config_promote_failed(inputs)
});
/**
* | output |
* | --- |
* | "Failed to save policy" |
*
* @param {Worker_Config_Save_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_save_failed = /** @type {((inputs?: Worker_Config_Save_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Save_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_save_failed(inputs)
	return __en.worker_config_save_failed(inputs)
});
/**
* | output |
* | --- |
* | "Global default policy saved" |
*
* @param {Worker_Config_Saved_GlobalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_saved_global = /** @type {((inputs?: Worker_Config_Saved_GlobalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Saved_GlobalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_saved_global(inputs)
	return __en.worker_config_saved_global(inputs)
});
/**
* | output |
* | --- |
* | "Policy saved to .owlgate/policy.yaml" |
*
* @param {Worker_Config_Saved_LocalInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_saved_local = /** @type {((inputs?: Worker_Config_Saved_LocalInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Saved_LocalInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_saved_local(inputs)
	return __en.worker_config_saved_local(inputs)
});
/**
* | output |
* | --- |
* | "Policy saved on {envName}" |
*
* @param {Worker_Config_Saved_RemoteInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_saved_remote = /** @type {((inputs: Worker_Config_Saved_RemoteInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Saved_RemoteInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_saved_remote(inputs)
	return __en.worker_config_saved_remote(inputs)
});
/**
* | output |
* | --- |
* | "No fields specified to reset to global inheritance." |
*
* @param {Worker_Config_Unset_EmptyInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_unset_empty = /** @type {((inputs?: Worker_Config_Unset_EmptyInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Unset_EmptyInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_unset_empty(inputs)
	return __en.worker_config_unset_empty(inputs)
});
/**
* | output |
* | --- |
* | "Failed to reset inheritance" |
*
* @param {Worker_Config_Unset_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_config_unset_failed = /** @type {((inputs?: Worker_Config_Unset_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Config_Unset_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_config_unset_failed(inputs)
	return __en.worker_config_unset_failed(inputs)
});
/**
* | output |
* | --- |
* | "Accepted {caseId}" |
*
* @param {Worker_Decision_AcceptedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_accepted = /** @type {((inputs: Worker_Decision_AcceptedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_AcceptedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_accepted(inputs)
	return __en.worker_decision_accepted(inputs)
});
/**
* | output |
* | --- |
* | "Accepted {caseId} ({optionId})" |
*
* @param {Worker_Decision_Accepted_OptInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_accepted_opt = /** @type {((inputs: Worker_Decision_Accepted_OptInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Accepted_OptInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_accepted_opt(inputs)
	return __en.worker_decision_accepted_opt(inputs)
});
/**
* | output |
* | --- |
* | "Decision {caseId} is already accepted; no action needed" |
*
* @param {Worker_Decision_Already_AcceptedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_already_accepted = /** @type {((inputs: Worker_Decision_Already_AcceptedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Already_AcceptedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_already_accepted(inputs)
	return __en.worker_decision_already_accepted(inputs)
});
/**
* | output |
* | --- |
* | "Decision {caseId} already rolled back; skipped duplicate action" |
*
* @param {Worker_Decision_Already_Rolled_BackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_already_rolled_back = /** @type {((inputs: Worker_Decision_Already_Rolled_BackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Already_Rolled_BackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_already_rolled_back(inputs)
	return __en.worker_decision_already_rolled_back(inputs)
});
/**
* | output |
* | --- |
* | "Manual compensation required" |
*
* @param {Worker_Decision_Manual_FallbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_manual_fallback = /** @type {((inputs?: Worker_Decision_Manual_FallbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Manual_FallbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_manual_fallback(inputs)
	return __en.worker_decision_manual_fallback(inputs)
});
/**
* | output |
* | --- |
* | "; then run {cmd}" |
*
* @param {Worker_Decision_Manual_NextInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_manual_next = /** @type {((inputs: Worker_Decision_Manual_NextInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Manual_NextInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_manual_next(inputs)
	return __en.worker_decision_manual_next(inputs)
});
/**
* | output |
* | --- |
* | "Manual rollback required{reason}: {summary}{next}" |
*
* @param {Worker_Decision_Manual_RollbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_manual_rollback = /** @type {((inputs: Worker_Decision_Manual_RollbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Manual_RollbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_manual_rollback(inputs)
	return __en.worker_decision_manual_rollback(inputs)
});
/**
* | output |
* | --- |
* | "{summary}; command: {command}" |
*
* @param {Worker_Decision_Manual_Summary_CmdInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_manual_summary_cmd = /** @type {((inputs: Worker_Decision_Manual_Summary_CmdInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Manual_Summary_CmdInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_manual_summary_cmd(inputs)
	return __en.worker_decision_manual_summary_cmd(inputs)
});
/**
* | output |
* | --- |
* | "Missing decision caseId." |
*
* @param {Worker_Decision_Missing_IdInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_missing_id = /** @type {((inputs?: Worker_Decision_Missing_IdInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Missing_IdInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_missing_id(inputs)
	return __en.worker_decision_missing_id(inputs)
});
/**
* | output |
* | --- |
* | "Recorded base_sha ({recorded}) does not match pre-decision baseline ({baseline})" |
*
* @param {Worker_Decision_Reason_Base_Sha_MismatchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_base_sha_mismatch = /** @type {((inputs: Worker_Decision_Reason_Base_Sha_MismatchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_Base_Sha_MismatchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_base_sha_mismatch(inputs)
	return __en.worker_decision_reason_base_sha_mismatch(inputs)
});
/**
* | output |
* | --- |
* | "Current branch ({current}) does not match decision branch ({expected})" |
*
* @param {Worker_Decision_Reason_Branch_MismatchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_branch_mismatch = /** @type {((inputs: Worker_Decision_Reason_Branch_MismatchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_Branch_MismatchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_branch_mismatch(inputs)
	return __en.worker_decision_reason_branch_mismatch(inputs)
});
/**
* | output |
* | --- |
* | "None of the {count} commit(s) in {baseSha7}..HEAD contain the attribution trailer (OwlGate-Decision: {caseId}); refusing to blindly revert the range" |
*
* @param {Worker_Decision_Reason_Missing_TrailerInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_missing_trailer = /** @type {((inputs: Worker_Decision_Reason_Missing_TrailerInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_Missing_TrailerInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_missing_trailer(inputs)
	return __en.worker_decision_reason_missing_trailer(inputs)
});
/**
* | output |
* | --- |
* | "Model-generated commands or manual steps are never executed directly in a shell" |
*
* @param {Worker_Decision_Reason_No_Direct_ShellInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_no_direct_shell = /** @type {((inputs?: Worker_Decision_Reason_No_Direct_ShellInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_No_Direct_ShellInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_no_direct_shell(inputs)
	return __en.worker_decision_reason_no_direct_shell(inputs)
});
/**
* | output |
* | --- |
* | "Current repository ({current}) does not match decision repository ({expected})" |
*
* @param {Worker_Decision_Reason_Repo_MismatchInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_repo_mismatch = /** @type {((inputs: Worker_Decision_Reason_Repo_MismatchInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_Repo_MismatchInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_repo_mismatch(inputs)
	return __en.worker_decision_reason_repo_mismatch(inputs)
});
/**
* | output |
* | --- |
* | "Automatic revert of attributed commit(s) ({commits}) hit a conflict and was aborted: {detail}" |
*
* @param {Worker_Decision_Reason_Revert_ConflictInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_revert_conflict = /** @type {((inputs: Worker_Decision_Reason_Revert_ConflictInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_Revert_ConflictInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_revert_conflict(inputs)
	return __en.worker_decision_reason_revert_conflict(inputs)
});
/**
* | output |
* | --- |
* | "Unable to verify repository ownership for worktree {worktree}" |
*
* @param {Worker_Decision_Reason_Worktree_UnverifiedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_reason_worktree_unverified = /** @type {((inputs: Worker_Decision_Reason_Worktree_UnverifiedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Reason_Worktree_UnverifiedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_reason_worktree_unverified(inputs)
	return __en.worker_decision_reason_worktree_unverified(inputs)
});
/**
* | output |
* | --- |
* | "Rolled back {caseId}" |
*
* @param {Worker_Decision_Rolled_BackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_rolled_back = /** @type {((inputs: Worker_Decision_Rolled_BackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Rolled_BackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_rolled_back(inputs)
	return __en.worker_decision_rolled_back(inputs)
});
/**
* | output |
* | --- |
* | "Rolled back {caseId} (reverted commit(s): {commits})" |
*
* @param {Worker_Decision_Rolled_Back_CommitsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_rolled_back_commits = /** @type {((inputs: Worker_Decision_Rolled_Back_CommitsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_Rolled_Back_CommitsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_rolled_back_commits(inputs)
	return __en.worker_decision_rolled_back_commits(inputs)
});
/**
* | output |
* | --- |
* | "Decision review updated" |
*
* @param {Worker_Decision_UpdatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_decision_updated = /** @type {((inputs?: Worker_Decision_UpdatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Decision_UpdatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_decision_updated(inputs)
	return __en.worker_decision_updated(inputs)
});
/**
* | output |
* | --- |
* | "Installed auto-guidance hook for {agent}" |
*
* @param {Worker_Guidance_Install_AgentInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_install_agent = /** @type {((inputs: Worker_Guidance_Install_AgentInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Install_AgentInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_install_agent(inputs)
	return __en.worker_guidance_install_agent(inputs)
});
/**
* | output |
* | --- |
* | "Installed auto-guidance hooks" |
*
* @param {Worker_Guidance_Install_AllInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_install_all = /** @type {((inputs?: Worker_Guidance_Install_AllInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Install_AllInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_install_all(inputs)
	return __en.worker_guidance_install_all(inputs)
});
/**
* | output |
* | --- |
* | "Invalid guidance action" |
*
* @param {Worker_Guidance_Invalid_ActionInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_invalid_action = /** @type {((inputs?: Worker_Guidance_Invalid_ActionInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Invalid_ActionInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_invalid_action(inputs)
	return __en.worker_guidance_invalid_action(inputs)
});
/**
* | output |
* | --- |
* | "Failed to read local guidance status" |
*
* @param {Worker_Guidance_Read_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_read_failed = /** @type {((inputs?: Worker_Guidance_Read_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Read_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_read_failed(inputs)
	return __en.worker_guidance_read_failed(inputs)
});
/**
* | output |
* | --- |
* | "Failed to update remote guidance" |
*
* @param {Worker_Guidance_Remote_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_remote_failed = /** @type {((inputs?: Worker_Guidance_Remote_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Remote_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_remote_failed(inputs)
	return __en.worker_guidance_remote_failed(inputs)
});
/**
* | output |
* | --- |
* | "Removed auto-guidance hook for {agent}" |
*
* @param {Worker_Guidance_Uninstall_AgentInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_uninstall_agent = /** @type {((inputs: Worker_Guidance_Uninstall_AgentInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Uninstall_AgentInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_uninstall_agent(inputs)
	return __en.worker_guidance_uninstall_agent(inputs)
});
/**
* | output |
* | --- |
* | "Removed auto-guidance hooks" |
*
* @param {Worker_Guidance_Uninstall_AllInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_guidance_uninstall_all = /** @type {((inputs?: Worker_Guidance_Uninstall_AllInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Guidance_Uninstall_AllInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_guidance_uninstall_all(inputs)
	return __en.worker_guidance_uninstall_all(inputs)
});
/**
* | output |
* | --- |
* | "Cannot reach host {envName}" |
*
* @param {Worker_Host_UnreachableInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_host_unreachable = /** @type {((inputs: Worker_Host_UnreachableInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Host_UnreachableInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_host_unreachable(inputs)
	return __en.worker_host_unreachable(inputs)
});
/**
* | output |
* | --- |
* | "Source repo lacks verifiable owner/repo identity; skipped remote sync" |
*
* @param {Worker_Lease_No_SlugInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_lease_no_slug = /** @type {((inputs?: Worker_Lease_No_SlugInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Lease_No_SlugInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_lease_no_slug(inputs)
	return __en.worker_lease_no_slug(inputs)
});
/**
* | output |
* | --- |
* | "Remote host {label} has multiple repos matching {slug}; skipped" |
*
* @param {Worker_Lease_Remote_AmbiguousInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_lease_remote_ambiguous = /** @type {((inputs: Worker_Lease_Remote_AmbiguousInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Lease_Remote_AmbiguousInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_lease_remote_ambiguous(inputs)
	return __en.worker_lease_remote_ambiguous(inputs)
});
/**
* | output |
* | --- |
* | "Failed to grant remote delegation lease" |
*
* @param {Worker_Lease_Remote_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_lease_remote_failed = /** @type {((inputs?: Worker_Lease_Remote_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Lease_Remote_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_lease_remote_failed(inputs)
	return __en.worker_lease_remote_failed(inputs)
});
/**
* | output |
* | --- |
* | "Remote host {label} has no verified repo matching {slug}; skipped" |
*
* @param {Worker_Lease_Remote_Missing_RepoInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_lease_remote_missing_repo = /** @type {((inputs: Worker_Lease_Remote_Missing_RepoInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Lease_Remote_Missing_RepoInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_lease_remote_missing_repo(inputs)
	return __en.worker_lease_remote_missing_repo(inputs)
});
/**
* | output |
* | --- |
* | "Remote host {label} CLI{version} does not support timed delegation leases; skipped. Upgrade CLI first." |
*
* @param {Worker_Lease_Remote_UnsupportedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_lease_remote_unsupported = /** @type {((inputs: Worker_Lease_Remote_UnsupportedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Lease_Remote_UnsupportedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_lease_remote_unsupported(inputs)
	return __en.worker_lease_remote_unsupported(inputs)
});
/**
* | output |
* | --- |
* | "Failed to open file: {detail}" |
*
* @param {Worker_Open_File_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_open_file_failed = /** @type {((inputs: Worker_Open_File_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Open_File_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_open_file_failed(inputs)
	return __en.worker_open_file_failed(inputs)
});
/**
* | output |
* | --- |
* | "Invalid file path or outside worktree" |
*
* @param {Worker_Open_File_Invalid_PathInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_open_file_invalid_path = /** @type {((inputs?: Worker_Open_File_Invalid_PathInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Open_File_Invalid_PathInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_open_file_invalid_path(inputs)
	return __en.worker_open_file_invalid_path(inputs)
});
/**
* | output |
* | --- |
* | "Matching Orca workspace not found; open it in the left sidebar first" |
*
* @param {Worker_Open_File_No_WsInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_open_file_no_ws = /** @type {((inputs?: Worker_Open_File_No_WsInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Open_File_No_WsInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_open_file_no_ws(inputs)
	return __en.worker_open_file_no_ws(inputs)
});
/**
* | output |
* | --- |
* | "This Orca host does not support opening files in editor" |
*
* @param {Worker_Open_File_UnsupportedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_open_file_unsupported = /** @type {((inputs?: Worker_Open_File_UnsupportedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Open_File_UnsupportedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_open_file_unsupported(inputs)
	return __en.worker_open_file_unsupported(inputs)
});
/**
* | output |
* | --- |
* | "Resumed Reviewer & Oracle dispatch" |
*
* @param {Worker_Pause_OffInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_pause_off = /** @type {((inputs?: Worker_Pause_OffInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Pause_OffInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_pause_off(inputs)
	return __en.worker_pause_off(inputs)
});
/**
* | output |
* | --- |
* | "Paused new Reviewer & Oracle dispatch" |
*
* @param {Worker_Pause_OnInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_pause_on = /** @type {((inputs?: Worker_Pause_OnInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Pause_OnInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_pause_on(inputs)
	return __en.worker_pause_on(inputs)
});
/**
* | output |
* | --- |
* | "Failed to read local quotas" |
*
* @param {Worker_Quotas_Read_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_quotas_read_failed = /** @type {((inputs?: Worker_Quotas_Read_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Quotas_Read_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_quotas_read_failed(inputs)
	return __en.worker_quotas_read_failed(inputs)
});
/**
* | output |
* | --- |
* | "Install failed on {envName}: {detail}" |
*
* @param {Worker_Remote_Cli_Install_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_install_failed = /** @type {((inputs: Worker_Remote_Cli_Install_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Install_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_install_failed(inputs)
	return __en.worker_remote_cli_install_failed(inputs)
});
/**
* | output |
* | --- |
* | "Install timed out on {envName}; check paired host connectivity and Node >= 24." |
*
* @param {Worker_Remote_Cli_Install_TimeoutInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_install_timeout = /** @type {((inputs: Worker_Remote_Cli_Install_TimeoutInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Install_TimeoutInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_install_timeout(inputs)
	return __en.worker_remote_cli_install_timeout(inputs)
});
/**
* | output |
* | --- |
* | "Installer startup timed out on {envName}; verify Node >= 24 on paired host." |
*
* @param {Worker_Remote_Cli_Installer_TimeoutInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_installer_timeout = /** @type {((inputs: Worker_Remote_Cli_Installer_TimeoutInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Installer_TimeoutInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_installer_timeout(inputs)
	return __en.worker_remote_cli_installer_timeout(inputs)
});
/**
* | output |
* | --- |
* | "Host {envName} did not return a terminal handle." |
*
* @param {Worker_Remote_Cli_No_HandleInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_no_handle = /** @type {((inputs: Worker_Remote_Cli_No_HandleInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_No_HandleInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_no_handle(inputs)
	return __en.worker_remote_cli_no_handle(inputs)
});
/**
* | output |
* | --- |
* | "No usable workspace found on {envName}." |
*
* @param {Worker_Remote_Cli_No_WorkspaceInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_no_workspace = /** @type {((inputs: Worker_Remote_Cli_No_WorkspaceInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_No_WorkspaceInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_no_workspace(inputs)
	return __en.worker_remote_cli_no_workspace(inputs)
});
/**
* | output |
* | --- |
* | "Unable to open terminal on {envName}: {detail}" |
*
* @param {Worker_Remote_Cli_Open_Term_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_open_term_failed = /** @type {((inputs: Worker_Remote_Cli_Open_Term_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Open_Term_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_open_term_failed(inputs)
	return __en.worker_remote_cli_open_term_failed(inputs)
});
/**
* | output |
* | --- |
* | "{envName} CLI synced to bundled v{version}." |
*
* @param {Worker_Remote_Cli_SyncedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_synced = /** @type {((inputs: Worker_Remote_Cli_SyncedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_SyncedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_synced(inputs)
	return __en.worker_remote_cli_synced(inputs)
});
/**
* | output |
* | --- |
* | "{envName} CLI synced to bundled v{version} (existing non-plugin shim preserved)." |
*
* @param {Worker_Remote_Cli_Synced_PreservedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_synced_preserved = /** @type {((inputs: Worker_Remote_Cli_Synced_PreservedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Synced_PreservedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_synced_preserved(inputs)
	return __en.worker_remote_cli_synced_preserved(inputs)
});
/**
* | output |
* | --- |
* | "Failed to transfer install package to {envName} (chunk {chunk}/{total}): {detail}" |
*
* @param {Worker_Remote_Cli_Transfer_FailedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_transfer_failed = /** @type {((inputs: Worker_Remote_Cli_Transfer_FailedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Transfer_FailedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_transfer_failed(inputs)
	return __en.worker_remote_cli_transfer_failed(inputs)
});
/**
* | output |
* | --- |
* | "Package transfer timed out on {envName} (chunk {chunk}/{total}); check paired host connectivity." |
*
* @param {Worker_Remote_Cli_Transfer_TimeoutInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_cli_transfer_timeout = /** @type {((inputs: Worker_Remote_Cli_Transfer_TimeoutInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Cli_Transfer_TimeoutInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_cli_transfer_timeout(inputs)
	return __en.worker_remote_cli_transfer_timeout(inputs)
});
/**
* | output |
* | --- |
* | "Remote {envName} CLI is outdated; upgrade CLI below to use Agent Auto-Guidance." |
*
* @param {Worker_Remote_Guidance_OutdatedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_guidance_outdated = /** @type {((inputs: Worker_Remote_Guidance_OutdatedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Guidance_OutdatedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_guidance_outdated(inputs)
	return __en.worker_remote_guidance_outdated(inputs)
});
/**
* | output |
* | --- |
* | "No active terminal found on remote host {envName}; click to open the remote project from the Orca sidebar." |
*
* @param {Worker_Remote_Jump_FallbackInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_jump_fallback = /** @type {((inputs: Worker_Remote_Jump_FallbackInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Jump_FallbackInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_jump_fallback(inputs)
	return __en.worker_remote_jump_fallback(inputs)
});
/**
* | output |
* | --- |
* | "Unable to focus session on remote host {envName} ({detail}); open the remote project from the Orca sidebar." |
*
* @param {Worker_Remote_Jump_Fallback_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_jump_fallback_err = /** @type {((inputs: Worker_Remote_Jump_Fallback_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Jump_Fallback_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_jump_fallback_err(inputs)
	return __en.worker_remote_jump_fallback_err(inputs)
});
/**
* | output |
* | --- |
* | "Switched to matching workspace on {envName}." |
*
* @param {Worker_Remote_Jump_FocusedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_jump_focused = /** @type {((inputs: Worker_Remote_Jump_FocusedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Jump_FocusedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_jump_focused(inputs)
	return __en.worker_remote_jump_focused(inputs)
});
/**
* | output |
* | --- |
* | "Switched to matching workspace on {envName} (could not resume session directly: {detail})." |
*
* @param {Worker_Remote_Jump_Focused_Resume_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_jump_focused_resume_err = /** @type {((inputs: Worker_Remote_Jump_Focused_Resume_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Jump_Focused_Resume_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_jump_focused_resume_err(inputs)
	return __en.worker_remote_jump_focused_resume_err(inputs)
});
/**
* | output |
* | --- |
* | "Session running; switched to matching workspace on {envName}." |
*
* @param {Worker_Remote_Jump_Running_FocusedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_remote_jump_running_focused = /** @type {((inputs: Worker_Remote_Jump_Running_FocusedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Remote_Jump_Running_FocusedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_remote_jump_running_focused(inputs)
	return __en.worker_remote_jump_running_focused(inputs)
});
/**
* | output |
* | --- |
* | "Custom script path is not configured." |
*
* @param {Worker_Script_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_script_missing = /** @type {((inputs?: Worker_Script_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Script_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_script_missing(inputs)
	return __en.worker_script_missing(inputs)
});
/**
* | output |
* | --- |
* | "Session is no longer in Orca history" |
*
* @param {Worker_Session_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_missing = /** @type {((inputs?: Worker_Session_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_missing(inputs)
	return __en.worker_session_missing(inputs)
});
/**
* | output |
* | --- |
* | "Failed to focus running terminal: {detail}" |
*
* @param {Worker_Session_Open_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_open_err = /** @type {((inputs: Worker_Session_Open_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Open_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_open_err(inputs)
	return __en.worker_session_open_err(inputs)
});
/**
* | output |
* | --- |
* | "Failed to open remote workspace: {detail}" |
*
* @param {Worker_Session_Remote_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_remote_err = /** @type {((inputs: Worker_Session_Remote_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Remote_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_remote_err(inputs)
	return __en.worker_session_remote_err(inputs)
});
/**
* | output |
* | --- |
* | "Switched to remote workspace" |
*
* @param {Worker_Session_Remote_FocusedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_remote_focused = /** @type {((inputs?: Worker_Session_Remote_FocusedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Remote_FocusedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_remote_focused(inputs)
	return __en.worker_session_remote_focused(inputs)
});
/**
* | output |
* | --- |
* | "Switched to remote workspace (could not resume session: {detail})" |
*
* @param {Worker_Session_Remote_Focused_Resume_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_remote_focused_resume_err = /** @type {((inputs: Worker_Session_Remote_Focused_Resume_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Remote_Focused_Resume_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_remote_focused_resume_err(inputs)
	return __en.worker_session_remote_focused_resume_err(inputs)
});
/**
* | output |
* | --- |
* | "Matching remote workspace not found; open the project in Orca first" |
*
* @param {Worker_Session_Remote_MissingInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_remote_missing = /** @type {((inputs?: Worker_Session_Remote_MissingInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Remote_MissingInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_remote_missing(inputs)
	return __en.worker_session_remote_missing(inputs)
});
/**
* | output |
* | --- |
* | "Failed to resume session: {detail}" |
*
* @param {Worker_Session_Resume_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_resume_err = /** @type {((inputs: Worker_Session_Resume_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Resume_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_resume_err(inputs)
	return __en.worker_session_resume_err(inputs)
});
/**
* | output |
* | --- |
* | "Session running; switched to its workspace" |
*
* @param {Worker_Session_Running_FocusedInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_running_focused = /** @type {((inputs?: Worker_Session_Running_FocusedInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Running_FocusedInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_running_focused(inputs)
	return __en.worker_session_running_focused(inputs)
});
/**
* | output |
* | --- |
* | "Session running, but no focusable terminal or workspace found" |
*
* @param {Worker_Session_Running_UnreachableInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_running_unreachable = /** @type {((inputs?: Worker_Session_Running_UnreachableInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Running_UnreachableInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_running_unreachable(inputs)
	return __en.worker_session_running_unreachable(inputs)
});
/**
* | output |
* | --- |
* | "Failed to open running workspace: {detail}" |
*
* @param {Worker_Session_Ws_ErrInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_session_ws_err = /** @type {((inputs: Worker_Session_Ws_ErrInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Session_Ws_ErrInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_session_ws_err(inputs)
	return __en.worker_session_ws_err(inputs)
});
/**
* | output |
* | --- |
* | "Policy target file changed; reloaded effective policy" |
*
* @param {Worker_Target_ConflictInputs} inputs
* @param {{ locale?: "en" | "zh-CN" }} options
* @returns {LocalizedString}
*/
export const worker_target_conflict = /** @type {((inputs?: Worker_Target_ConflictInputs, options?: { locale?: "en" | "zh-CN" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Worker_Target_ConflictInputs, { locale?: "en" | "zh-CN" }, {}>} */ ((inputs = {}, options = {}) => {
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "zh-CN") return __zh_cn2.worker_target_conflict(inputs)
	return __en.worker_target_conflict(inputs)
});