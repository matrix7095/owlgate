/* eslint-disable */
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


export const common_cancel = /** @type {(inputs: Common_CancelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Cancel`)
};

export const common_close = /** @type {(inputs: Common_CloseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Close`)
};

export const common_collapse = /** @type {(inputs: Common_CollapseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Collapse`)
};

export const common_copy = /** @type {(inputs: Common_CopyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy`)
};

export const common_current = /** @type {(inputs: Common_CurrentInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Current`)
};

export const common_default = /** @type {(inputs: Common_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Default`)
};

export const common_export = /** @type {(inputs: Common_ExportInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Export`)
};

export const common_install = /** @type {(inputs: Common_InstallInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Install`)
};

export const common_installing = /** @type {(inputs: Common_InstallingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Installing…`)
};

export const common_local = /** @type {(inputs: Common_LocalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Local`)
};

export const common_local_cli = /** @type {(inputs: Common_Local_CliInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Local CLI`)
};

export const common_none = /** @type {(inputs: Common_NoneInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`None`)
};

export const common_off = /** @type {(inputs: Common_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Off`)
};

export const common_offline = /** @type {(inputs: Common_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Offline`)
};

export const common_on = /** @type {(inputs: Common_OnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`On`)
};

export const common_operation_failed = /** @type {(inputs: Common_Operation_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Operation failed`)
};

export const common_paired_env = /** @type {(inputs: Common_Paired_EnvInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Paired env ${i?.envName}`)
};

export const common_refresh = /** @type {(inputs: Common_RefreshInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Refresh`)
};

export const common_remove = /** @type {(inputs: Common_RemoveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Remove`)
};

export const common_repair = /** @type {(inputs: Common_RepairInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Repair`)
};

export const common_retry = /** @type {(inputs: Common_RetryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Retry`)
};

export const common_save = /** @type {(inputs: Common_SaveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Save`)
};

export const common_settings = /** @type {(inputs: Common_SettingsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Settings`)
};

export const common_submitting = /** @type {(inputs: Common_SubmittingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Submitting…`)
};

export const common_syncing = /** @type {(inputs: Common_SyncingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Syncing…`)
};

export const common_test = /** @type {(inputs: Common_TestInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Test`)
};

export const common_testing = /** @type {(inputs: Common_TestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Testing…`)
};

export const common_undo = /** @type {(inputs: Common_UndoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Discard`)
};

export const common_unknown_time = /** @type {(inputs: Common_Unknown_TimeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unknown time`)
};

export const common_unsaved = /** @type {(inputs: Common_UnsavedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unsaved`)
};

export const common_upgrade = /** @type {(inputs: Common_UpgradeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Upgrade`)
};

export const common_upgrading = /** @type {(inputs: Common_UpgradingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Upgrading…`)
};

export const delegation_accept = /** @type {(inputs: Delegation_AcceptInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Accept`)
};

export const delegation_accepted = /** @type {(inputs: Delegation_AcceptedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Accepted`)
};

export const delegation_allow_repo = /** @type {(inputs: Delegation_Allow_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Allow delegation in this repo`)
};

export const delegation_comp_command_fallback = /** @type {(inputs: Delegation_Comp_Command_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Run compensation command manually`)
};

export const delegation_comp_command_label = /** @type {(inputs: Delegation_Comp_Command_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Suggested rollback command (manual)`)
};

export const delegation_comp_git_revert_detail = /** @type {(inputs: Delegation_Comp_Git_Revert_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Base ${i?.sha} · reverts decision commits only`)
};

export const delegation_comp_git_revert_label = /** @type {(inputs: Delegation_Comp_Git_Revert_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Attributed commit revert`)
};

export const delegation_comp_manual_fallback = /** @type {(inputs: Delegation_Comp_Manual_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Review and roll back manually`)
};

export const delegation_comp_manual_label = /** @type {(inputs: Delegation_Comp_Manual_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Manual handling`)
};

export const delegation_copied_demo = /** @type {(inputs: Delegation_Copied_DemoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Copied ${i?.fileName}`)
};

export const delegation_copy_code = /** @type {(inputs: Delegation_Copy_CodeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy code`)
};

export const delegation_custom_script_label = /** @type {(inputs: Delegation_Custom_Script_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom script (optional, overrides quiet window)`)
};

export const delegation_custom_script_path_aria = /** @type {(inputs: Delegation_Custom_Script_Path_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom script path`)
};

export const delegation_custom_tz_label = /** @type {(inputs: Delegation_Custom_Tz_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom IANA timezone`)
};

export const delegation_custom_tz_option = /** @type {(inputs: Delegation_Custom_Tz_OptionInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Other IANA timezone…`)
};

export const delegation_custom_tz_placeholder = /** @type {(inputs: Delegation_Custom_Tz_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`e.g. Europe/Amsterdam`)
};

export const delegation_demo_hide = /** @type {(inputs: Delegation_Demo_HideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Hide examples`)
};

export const delegation_demo_hint_save = /** @type {(inputs: Delegation_Demo_Hint_SaveInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Save to ${i?.path}, click "Use path", then click "Test" (or enter your actual path).`)
};

export const delegation_demo_holiday_label = /** @type {(inputs: Delegation_Demo_Holiday_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`China holidays`)
};

export const delegation_demo_holiday_summary = /** @type {(inputs: Delegation_Demo_Holiday_SummaryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegate on statutory holidays & weekends; use quiet window on makeup workdays`)
};

export const delegation_demo_protocol = /** @type {(inputs: Delegation_Demo_ProtocolInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.summary}. Supports .mjs / .js / .py / .ps1 or executables returning resting / online / default or one-line JSON within 2s (reads OWLGATE_TIMEZONE, OWLGATE_NOW_ISO).`)
};

export const delegation_demo_save_failed_copied = /** @type {(inputs: Delegation_Demo_Save_Failed_CopiedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Save failed; copied ${i?.fileName} to clipboard`)
};

export const delegation_demo_saved = /** @type {(inputs: Delegation_Demo_SavedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Saved ${i?.fileName}; if saved under ~/.config/owlgate/probes/, click "Use path" then "Test"`)
};

export const delegation_demo_show = /** @type {(inputs: Delegation_Demo_ShowInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Examples`)
};

export const delegation_demo_weekend_label = /** @type {(inputs: Delegation_Demo_Weekend_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Minimal example`)
};

export const delegation_demo_weekend_summary = /** @type {(inputs: Delegation_Demo_Weekend_SummaryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegate all day on weekends; follow quiet window on weekdays`)
};

export const delegation_drawer_close = /** @type {(inputs: Delegation_Drawer_CloseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Close delegation drawer`)
};

export const delegation_drawer_hint = /** @type {(inputs: Delegation_Drawer_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Returns to online automatically on expiry; L2 red lines are never delegated`)
};

export const delegation_drawer_title = /** @type {(inputs: Delegation_Drawer_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Grant delegation lease`)
};

export const delegation_err_invalid_tz = /** @type {(inputs: Delegation_Err_Invalid_TzInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid timezone: ${i?.tz} (use an IANA timezone such as Asia/Shanghai)`)
};

export const delegation_err_window_format = /** @type {(inputs: Delegation_Err_Window_FormatInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quiet window must be HH:MM-HH:MM (e.g. 23:00-08:30)`)
};

export const delegation_err_window_range = /** @type {(inputs: Delegation_Err_Window_RangeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quiet window hours must be 00-23 and minutes 00-59`)
};

export const delegation_err_window_same = /** @type {(inputs: Delegation_Err_Window_SameInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quiet window start and end cannot be identical`)
};

export const delegation_fill_path = /** @type {(inputs: Delegation_Fill_PathInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Use path`)
};

export const delegation_footer_btn = /** @type {(inputs: Delegation_Footer_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegate`)
};

export const delegation_footer_btn_tip = /** @type {(inputs: Delegation_Footer_Btn_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Grant a time-bounded delegation lease`)
};

export const delegation_footer_go_online = /** @type {(inputs: Delegation_Footer_Go_OnlineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Go online`)
};

export const delegation_footer_go_online_tip = /** @type {(inputs: Delegation_Footer_Go_Online_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegated; click to return online`)
};

export const delegation_footer_revoke = /** @type {(inputs: Delegation_Footer_RevokeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Revoke lease`)
};

export const delegation_footer_revoke_tip = /** @type {(inputs: Delegation_Footer_Revoke_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Active lease; click to revoke and return online`)
};

export const delegation_footer_revoking = /** @type {(inputs: Delegation_Footer_RevokingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Revoking…`)
};

export const delegation_grant_btn = /** @type {(inputs: Delegation_Grant_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Grant lease`)
};

export const delegation_grant_failed = /** @type {(inputs: Delegation_Grant_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to grant delegation lease`)
};

export const delegation_granted = /** @type {(inputs: Delegation_GrantedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegation lease granted`)
};

export const delegation_granted_partial_title = /** @type {(inputs: Delegation_Granted_Partial_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Lease granted; ${i?.count} remote host(s) skipped`)
};

export const delegation_granted_with_skips = /** @type {(inputs: Delegation_Granted_With_SkipsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Delegation lease granted (${i?.count} remote host(s) skipped: ${i?.hosts})`)
};

export const delegation_granting = /** @type {(inputs: Delegation_GrantingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Granting…`)
};

export const delegation_pending_count = /** @type {(inputs: Delegation_Pending_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count}`)
};

export const delegation_pending_title = /** @type {(inputs: Delegation_Pending_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Pending delegated decisions`)
};

export const delegation_quiet_window_label = /** @type {(inputs: Delegation_Quiet_Window_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quiet window`)
};

export const delegation_reason_disabled_in_repo = /** @type {(inputs: Delegation_Reason_Disabled_In_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegation is disabled in this repository (delegation.enabled = false).`)
};

export const delegation_reason_lease_active = /** @type {(inputs: Delegation_Reason_Lease_ActiveInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Matched active delegation lease ${i?.leaseId} (remaining quota ${i?.remaining}/${i?.max}).`)
};

export const delegation_reason_lease_budget_exhausted = /** @type {(inputs: Delegation_Reason_Lease_Budget_ExhaustedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Delegation lease ${i?.leaseId} decision quota exhausted (${i?.used}/${i?.max}).`)
};

export const delegation_reason_online_default = /** @type {(inputs: Delegation_Reason_Online_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Online; L1 decisions require human confirmation.`)
};

export const delegation_reason_paused = /** @type {(inputs: Delegation_Reason_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate dispatch is paused.`)
};

export const delegation_reason_pep_blocked = /** @type {(inputs: Delegation_Reason_Pep_BlockedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`PEP rejected automatic delegation.`)
};

export const delegation_reason_pep_invalid_path = /** @type {(inputs: Delegation_Reason_Pep_Invalid_PathInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Path validation failed: ${i?.detail}`)
};

export const delegation_reason_pep_l2_risk = /** @type {(inputs: Delegation_Reason_Pep_L2_RiskInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Matched L2 red line (${i?.rules}); escalated to human.`)
};

export const delegation_reason_pep_outside_allowed_paths = /** @type {(inputs: Delegation_Reason_Pep_Outside_Allowed_PathsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Affected paths outside delegation.allowed_paths: ${i?.paths}`)
};

export const delegation_reason_quiet_window = /** @type {(inputs: Delegation_Reason_Quiet_WindowInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Within default quiet window (${i?.start}-${i?.end} ${i?.timezone}).`)
};

export const delegation_reason_script_online = /** @type {(inputs: Delegation_Reason_Script_OnlineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom script selected online mode.`)
};

export const delegation_reason_script_online_detail = /** @type {(inputs: Delegation_Reason_Script_Online_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Custom script selected online: ${i?.detail}`)
};

export const delegation_reason_script_resting = /** @type {(inputs: Delegation_Reason_Script_RestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom script selected resting mode.`)
};

export const delegation_reason_script_resting_detail = /** @type {(inputs: Delegation_Reason_Script_Resting_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Custom script selected resting: ${i?.detail}`)
};

export const delegation_repo_hint = /** @type {(inputs: Delegation_Repo_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Window and script inherit from global; disabling escalates all repo decisions to human. L2 red lines (policy/l2-rules.yaml) are never delegated.`)
};

export const delegation_review_accept_ok = /** @type {(inputs: Delegation_Review_Accept_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decision accepted`)
};

export const delegation_review_failed = /** @type {(inputs: Delegation_Review_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to submit decision review`)
};

export const delegation_review_rollback_ok = /** @type {(inputs: Delegation_Review_Rollback_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decision rolled back`)
};

export const delegation_revoke_failed = /** @type {(inputs: Delegation_Revoke_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to revoke delegation lease`)
};

export const delegation_revoked = /** @type {(inputs: Delegation_RevokedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegation lease revoked; back online`)
};

export const delegation_rollback = /** @type {(inputs: Delegation_RollbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Roll back`)
};

export const delegation_rolled_back = /** @type {(inputs: Delegation_Rolled_BackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Rolled back`)
};

export const delegation_save_file = /** @type {(inputs: Delegation_Save_FileInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Save file`)
};

export const delegation_scope_global = /** @type {(inputs: Delegation_Scope_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`All repos on this host`)
};

export const delegation_scope_repo = /** @type {(inputs: Delegation_Scope_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Current repo only`)
};

export const delegation_script_err = /** @type {(inputs: Delegation_Script_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Script error · ${i?.detail}`)
};

export const delegation_script_err_fallback = /** @type {(inputs: Delegation_Script_Err_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`fell back to quiet window`)
};

export const delegation_script_ok = /** @type {(inputs: Delegation_Script_OkInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Script OK · ${i?.state}`)
};

export const delegation_script_ok_reason = /** @type {(inputs: Delegation_Script_Ok_ReasonInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Script OK · ${i?.state} (${i?.reason})`)
};

export const delegation_script_state_default = /** @type {(inputs: Delegation_Script_State_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Fall back to quiet window`)
};

export const delegation_script_state_online = /** @type {(inputs: Delegation_Script_State_OnlineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Online`)
};

export const delegation_script_state_resting = /** @type {(inputs: Delegation_Script_State_RestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegated`)
};

export const delegation_script_test_failed = /** @type {(inputs: Delegation_Script_Test_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Script test failed`)
};

export const delegation_script_testing = /** @type {(inputs: Delegation_Script_TestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Testing script…`)
};

export const delegation_script_unconfigured = /** @type {(inputs: Delegation_Script_UnconfiguredInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Uses quiet window when unset`)
};

export const delegation_script_untested = /** @type {(inputs: Delegation_Script_UntestedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not tested · outputs online / resting / default`)
};

export const delegation_section_title = /** @type {(inputs: Delegation_Section_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegation`)
};

export const delegation_summary_custom_script = /** @type {(inputs: Delegation_Summary_Custom_ScriptInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom script`)
};

export const delegation_summary_no_window = /** @type {(inputs: Delegation_Summary_No_WindowInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No quiet window`)
};

export const delegation_summary_repo_allowed_inherit = /** @type {(inputs: Delegation_Summary_Repo_Allowed_InheritInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Allowed · inherits global`)
};

export const delegation_summary_repo_allowed_window = /** @type {(inputs: Delegation_Summary_Repo_Allowed_WindowInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Allowed · ${i?.window}`)
};

export const delegation_summary_repo_disabled = /** @type {(inputs: Delegation_Summary_Repo_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Disabled in repo`)
};

export const delegation_summary_temp_lease = /** @type {(inputs: Delegation_Summary_Temp_LeaseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Temporary lease active`)
};

export const delegation_sync_remote = /** @type {(inputs: Delegation_Sync_RemoteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Also sync to connected remote hosts`)
};

export const delegation_ttl_2h = /** @type {(inputs: Delegation_Ttl_2hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`2h`)
};

export const delegation_ttl_4h = /** @type {(inputs: Delegation_Ttl_4hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`4h`)
};

export const delegation_ttl_8h = /** @type {(inputs: Delegation_Ttl_8hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`8h`)
};

export const delegation_ttl_until_0900 = /** @type {(inputs: Delegation_Ttl_Until_0900Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Until 09:00`)
};

export const delegation_tz_current = /** @type {(inputs: Delegation_Tz_CurrentInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.label} (current)`)
};

export const delegation_tz_label = /** @type {(inputs: Delegation_Tz_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Timezone`)
};

export const delegation_tz_local = /** @type {(inputs: Delegation_Tz_LocalInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.label} (system)`)
};

export const footer_pause_dispatch = /** @type {(inputs: Footer_Pause_DispatchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Pause dispatch`)
};

export const footer_resume_dispatch = /** @type {(inputs: Footer_Resume_DispatchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Resume dispatch`)
};

export const gate_notify_carry_forward_body = /** @type {(inputs: Gate_Notify_Carry_Forward_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate: Branch source patch matches passed review ${i?.caseId} (${i?.sha7}), allowed through. If remote requires checks, run \`owlgate review\` after pushing to sync owlgate/review instantly.`)
};

export const gate_notify_carry_forward_title = /** @type {(inputs: Gate_Notify_Carry_Forward_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate: Carried forward review pass from ${i?.sha7}`)
};

export const gate_notify_delegation_conflict_blocking_title = /** @type {(inputs: Gate_Notify_Delegation_Conflict_Blocking_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Repo delegation override conflicts with global policy (still blocking)`)
};

export const gate_notify_delegation_conflict_enforcing_title = /** @type {(inputs: Gate_Notify_Delegation_Conflict_Enforcing_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Repo delegation override conflicts with global policy (enforcing global bounds)`)
};

export const gate_notify_global_relaxed_body = /** @type {(inputs: Gate_Notify_Global_Relaxed_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Global policy ${i?.path} includes relaxations: ${i?.detail}`)
};

export const gate_notify_global_relaxed_title = /** @type {(inputs: Gate_Notify_Global_Relaxed_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Global policy relaxed default gates`)
};

export const gate_notify_invalid_global_title = /** @type {(inputs: Gate_Notify_Invalid_Global_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Invalid global policy (ignored global layer; gating active)`)
};

export const gate_notify_invalid_layer_body = /** @type {(inputs: Gate_Notify_Invalid_Layer_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.error}. Fix ${i?.path} and run \`owlgate config show\` to verify.`)
};

export const gate_notify_invalid_policy_allow_body = /** @type {(inputs: Gate_Notify_Invalid_Policy_Allow_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.error}. Fix it and run \`owlgate policy test\` to verify.`)
};

export const gate_notify_invalid_policy_allow_title = /** @type {(inputs: Gate_Notify_Invalid_Policy_Allow_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: invalid policy config (allowed through)`)
};

export const gate_notify_invalid_primary_title = /** @type {(inputs: Gate_Notify_Invalid_Primary_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Invalid primary repo policy (ignored primary repo layer; gating active)`)
};

export const gate_notify_multi_layer_title = /** @type {(inputs: Gate_Notify_Multi_Layer_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Policy warnings (multi-layer)`)
};

export const gate_notify_primary_relaxed_body = /** @type {(inputs: Gate_Notify_Primary_Relaxed_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Inherited primary repo policy ${i?.path} includes relaxations: ${i?.detail}`)
};

export const gate_notify_primary_relaxed_title = /** @type {(inputs: Gate_Notify_Primary_Relaxed_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Primary repo policy relaxed default gates`)
};

export const gate_notify_retired_enforce_body = /** @type {(inputs: Gate_Notify_Retired_Enforce_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate: Policy file ${i?.path} uses retired key \`enforce\` (blocked). Remove that line and re-run review (or skip once with \`owlgate review --skip --reason "<reason>"\`).`)
};

export const gate_notify_retired_key_title = /** @type {(inputs: Gate_Notify_Retired_Key_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate: Policy contains retired key (blocked)`)
};

export const gate_notify_retired_reviewer_family_body = /** @type {(inputs: Gate_Notify_Retired_Reviewer_Family_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate: Policy file ${i?.path} uses retired key \`review.reviewer_family\` (blocked). Migrate to \`cross_family.reviewer\` and re-run review.`)
};

export const gate_policy_err_default_missing = /** @type {(inputs: Gate_Policy_Err_Default_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Built-in default policy not found (expected policy/default.yaml).`)
};

export const gate_policy_err_delegation_conflict = /** @type {(inputs: Gate_Policy_Err_Delegation_ConflictInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Repo policy ${i?.path} cannot relax global delegation boundary: ${i?.detail}`)
};

export const gate_policy_err_forbidden_repo_keys = /** @type {(inputs: Gate_Policy_Err_Forbidden_Repo_KeysInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid repo policy ${i?.path}: personal delegation keys (${i?.keys}) must be configured in global policy only.`)
};

export const gate_policy_err_invalid_config = /** @type {(inputs: Gate_Policy_Err_Invalid_ConfigInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid policy config in ${i?.path}: ${i?.detail}`)
};

export const gate_policy_err_invalid_timezone = /** @type {(inputs: Gate_Policy_Err_Invalid_TimezoneInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid policy config in ${i?.path}: invalid IANA timezone "${i?.timezone}".`)
};

export const gate_policy_err_io = /** @type {(inputs: Gate_Policy_Err_IoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to read policy file ${i?.path}: ${i?.detail}`)
};

export const gate_policy_err_l2_human_removed = /** @type {(inputs: Gate_Policy_Err_L2_Human_RemovedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Global policy ${i?.path} cannot remove the L2 human escalation rule (INV-18).`)
};

export const gate_policy_err_merged_config = /** @type {(inputs: Gate_Policy_Err_Merged_ConfigInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid merged policy config in ${i?.path}: ${i?.detail}`)
};

export const gate_policy_err_merged_global = /** @type {(inputs: Gate_Policy_Err_Merged_GlobalInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid merged policy after global layer ${i?.path}: ${i?.detail}`)
};

export const gate_policy_err_yaml = /** @type {(inputs: Gate_Policy_Err_YamlInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Invalid YAML syntax in ${i?.path}: ${i?.detail}`)
};

export const gate_relax_cross_family = /** @type {(inputs: Gate_Relax_Cross_FamilyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`gate-relaxation: cross_family.${i?.role} weakened (${i?.prev} -> ${i?.next})`)
};

export const gate_relax_delegation_enabled = /** @type {(inputs: Gate_Relax_Delegation_EnabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`gate-relaxation: delegation.enabled re-enabled over disabled baseline`)
};

export const gate_relax_delegation_paths_broadened = /** @type {(inputs: Gate_Relax_Delegation_Paths_BroadenedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`gate-relaxation: delegation.allowed_paths broadened beyond baseline`)
};

export const gate_relax_delegation_paths_removed = /** @type {(inputs: Gate_Relax_Delegation_Paths_RemovedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`gate-relaxation: delegation.allowed_paths removed or emptied`)
};

export const gate_relax_l2_human = /** @type {(inputs: Gate_Relax_L2_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`gate-relaxation: L2 human escalation rule removed or weakened`)
};

export const gate_relax_l2_rules = /** @type {(inputs: Gate_Relax_L2_RulesInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`gate-relaxation: L2 rules removed or weakened`)
};

export const gate_relax_skip_rule = /** @type {(inputs: Gate_Relax_Skip_RuleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`gate-relaxation: skip rule added or broadened`)
};

export const guidance_action_hint_disabled = /** @type {(inputs: Guidance_Action_Hint_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Run /hooks in Codex to enable the OwlGate hook`)
};

export const guidance_action_hint_install = /** @type {(inputs: Guidance_Action_Hint_InstallInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Run owlgate guidance install --agent ${i?.id}`)
};

export const guidance_action_hint_needs_trust = /** @type {(inputs: Guidance_Action_Hint_Needs_TrustInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Run /hooks in Codex to trust the OwlGate hook`)
};

export const guidance_action_hint_partial = /** @type {(inputs: Guidance_Action_Hint_PartialInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Click "Repair" or run owlgate guidance install --agent ${i?.id}`)
};

export const guidance_action_hint_paused = /** @type {(inputs: Guidance_Action_Hint_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Turn on "Enable auto-guidance" or run owlgate guidance on`)
};

export const guidance_badge_active_ratio = /** @type {(inputs: Guidance_Badge_Active_RatioInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.active}/${i?.supported} active`)
};

export const guidance_badge_loading = /** @type {(inputs: Guidance_Badge_LoadingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading…`)
};

export const guidance_badge_not_installed = /** @type {(inputs: Guidance_Badge_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not installed`)
};

export const guidance_badge_off = /** @type {(inputs: Guidance_Badge_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Off`)
};

export const guidance_badge_unavailable = /** @type {(inputs: Guidance_Badge_UnavailableInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unavailable`)
};

export const guidance_card_desc = /** @type {(inputs: Guidance_Card_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reminds agents to plan and review at session start without blocking actions`)
};

export const guidance_card_title = /** @type {(inputs: Guidance_Card_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Agent Auto-Guidance`)
};

export const guidance_enable_switch = /** @type {(inputs: Guidance_Enable_SwitchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Enable auto-guidance`)
};

export const guidance_install_all = /** @type {(inputs: Guidance_Install_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Install all`)
};

export const guidance_load_failed = /** @type {(inputs: Guidance_Load_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to load Agent auto-guidance status`)
};

export const guidance_loading_skeleton = /** @type {(inputs: Guidance_Loading_SkeletonInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading Agent auto-guidance status`)
};

export const guidance_no_agents = /** @type {(inputs: Guidance_No_AgentsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No installed agents detected on this host.`)
};

export const guidance_off_ok = /** @type {(inputs: Guidance_Off_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Auto-guidance disabled`)
};

export const guidance_on_ok = /** @type {(inputs: Guidance_On_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Auto-guidance enabled`)
};

export const guidance_reason_active = /** @type {(inputs: Guidance_Reason_ActiveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Active (reminds on session start, compaction, and turn start)`)
};

export const guidance_reason_disabled = /** @type {(inputs: Guidance_Reason_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate hook is explicitly disabled in Codex (enabled = false)`)
};

export const guidance_reason_needs_trust = /** @type {(inputs: Guidance_Reason_Needs_TrustInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Codex hook written; awaiting first-time trust confirmation`)
};

export const guidance_reason_not_installed = /** @type {(inputs: Guidance_Reason_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate auto-guidance hook is not installed`)
};

export const guidance_reason_partial = /** @type {(inputs: Guidance_Reason_PartialInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Installed in ${i?.installed}/${i?.total} config files; some copies missing`)
};

export const guidance_reason_paused = /** @type {(inputs: Guidance_Reason_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Hook installed, but global guidance switch is off`)
};

export const guidance_reason_unsupported = /** @type {(inputs: Guidance_Reason_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Auto-guidance not supported yet (use the global owlgate skill and push guard)`)
};

export const guidance_refresh_label = /** @type {(inputs: Guidance_Refresh_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Refresh Agent guidance status`)
};

export const guidance_remove_all = /** @type {(inputs: Guidance_Remove_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Remove all`)
};

export const guidance_removing = /** @type {(inputs: Guidance_RemovingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Removing…`)
};

export const guidance_state_active = /** @type {(inputs: Guidance_State_ActiveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Installed`)
};

export const guidance_state_disabled_by_user = /** @type {(inputs: Guidance_State_Disabled_By_UserInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Disabled`)
};

export const guidance_state_needs_trust = /** @type {(inputs: Guidance_State_Needs_TrustInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Needs trust`)
};

export const guidance_state_not_installed = /** @type {(inputs: Guidance_State_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not installed`)
};

export const guidance_state_partial = /** @type {(inputs: Guidance_State_PartialInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Partial`)
};

export const guidance_state_paused_by_switch = /** @type {(inputs: Guidance_State_Paused_By_SwitchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Off`)
};

export const guidance_state_unsupported = /** @type {(inputs: Guidance_State_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unsupported`)
};

export const guidance_update_failed = /** @type {(inputs: Guidance_Update_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to update Agent auto-guidance`)
};

export const guidance_updated = /** @type {(inputs: Guidance_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Agent auto-guidance updated`)
};

export const header_host_offline = /** @type {(inputs: Header_Host_OfflineInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.label} (offline)`)
};

export const header_host_select_label = /** @type {(inputs: Header_Host_Select_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Host`)
};

export const header_refresh_tip = /** @type {(inputs: Header_Refresh_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Refresh current host status`)
};

export const header_settings_back_tip = /** @type {(inputs: Header_Settings_Back_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Back to timeline`)
};

export const header_settings_open_tip = /** @type {(inputs: Header_Settings_Open_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Open settings`)
};

export const header_status_active = /** @type {(inputs: Header_Status_ActiveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Active`)
};

export const header_status_connecting = /** @type {(inputs: Header_Status_ConnectingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Connecting`)
};

export const header_status_delegated = /** @type {(inputs: Header_Status_DelegatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Delegated`)
};

export const header_status_delegated_rem = /** @type {(inputs: Header_Status_Delegated_RemInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Auto ${i?.rem}`)
};

export const header_status_disconnected = /** @type {(inputs: Header_Status_DisconnectedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Disconnected`)
};

export const header_status_offline = /** @type {(inputs: Header_Status_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Offline`)
};

export const header_status_paused = /** @type {(inputs: Header_Status_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Paused`)
};

export const lang_auto = /** @type {(inputs: Lang_AutoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Auto (Follow Orca)`)
};

export const lang_en = /** @type {(inputs: Lang_EnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`English`)
};

export const lang_label = /** @type {(inputs: Lang_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Language`)
};

export const lang_zh_cn = /** @type {(inputs: Lang_Zh_CnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`简体中文`)
};

export const notice_badge_disabled = /** @type {(inputs: Notice_Badge_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Worktree status badge disabled`)
};

export const notice_badge_enabled = /** @type {(inputs: Notice_Badge_EnabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Worktree status badge enabled`)
};

export const notice_badge_failed = /** @type {(inputs: Notice_Badge_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to update worktree status badge`)
};

export const notice_badge_style_updated = /** @type {(inputs: Notice_Badge_Style_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Worktree status badge style updated`)
};

export const notice_cli_install_btn = /** @type {(inputs: Notice_Cli_Install_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Install CLI`)
};

export const notice_cli_missing_text = /** @type {(inputs: Notice_Cli_Missing_TextInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Install CLI to view history and save policy on this host.`)
};

export const notice_cli_missing_title = /** @type {(inputs: Notice_Cli_Missing_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate CLI not installed on ${i?.host}`)
};

export const notice_cli_outdated_title = /** @type {(inputs: Notice_Cli_Outdated_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`CLI upgrade needed on ${i?.host}`)
};

export const notice_cli_reinstalled = /** @type {(inputs: Notice_Cli_ReinstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI reinstalled`)
};

export const notice_cli_updated = /** @type {(inputs: Notice_Cli_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI updated`)
};

export const notice_conflict_overwrite = /** @type {(inputs: Notice_Conflict_OverwriteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Overwrite with mine`)
};

export const notice_conflict_reloaded = /** @type {(inputs: Notice_Conflict_ReloadedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`File changed externally; reloaded latest`)
};

export const notice_conflict_up_to_date = /** @type {(inputs: Notice_Conflict_Up_To_DateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Configuration already matches latest`)
};

export const notice_copy_failed = /** @type {(inputs: Notice_Copy_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Copy failed: ${i?.detail}`)
};

export const notice_copy_no_clipboard = /** @type {(inputs: Notice_Copy_No_ClipboardInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy failed: no clipboard utility available in this environment.`)
};

export const notice_host_conn_error_title = /** @type {(inputs: Notice_Host_Conn_Error_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Connection issue on ${i?.host}`)
};

export const notice_host_switch_paused = /** @type {(inputs: Notice_Host_Switch_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unsaved edits in Settings; paused auto host switch. Save or discard first.`)
};

export const notice_jump_failed = /** @type {(inputs: Notice_Jump_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to jump to session`)
};

export const notice_load_failed = /** @type {(inputs: Notice_Load_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to load OwlGate status`)
};

export const notice_models_failed = /** @type {(inputs: Notice_Models_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to load model catalog`)
};

export const notice_open_file_failed = /** @type {(inputs: Notice_Open_File_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to open file`)
};

export const notice_partial_save_failed = /** @type {(inputs: Notice_Partial_Save_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Some config edits failed (${i?.detail}); unsaved edits kept in draft`)
};

export const notice_pause_failed = /** @type {(inputs: Notice_Pause_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to toggle pause state`)
};

export const notice_paused_off = /** @type {(inputs: Notice_Paused_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Dispatch resumed`)
};

export const notice_paused_on = /** @type {(inputs: Notice_Paused_OnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Dispatch paused`)
};

export const notice_policy_error_title = /** @type {(inputs: Notice_Policy_Error_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Policy config error`)
};

export const notice_saved = /** @type {(inputs: Notice_SavedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Configuration saved`)
};

export const notice_saved_overwrite = /** @type {(inputs: Notice_Saved_OverwriteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Configuration overwritten and saved`)
};

export const notice_stale_lead_never = /** @type {(inputs: Notice_Stale_Lead_NeverInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Not connected for over 1 minute since ${i?.clock}`)
};

export const notice_stale_lead_prior = /** @type {(inputs: Notice_Stale_Lead_PriorInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Data unchanged for over 1 minute since ${i?.clock}`)
};

export const notice_stale_reconnecting = /** @type {(inputs: Notice_Stale_ReconnectingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.lead}; reconnecting to ${i?.host}…`)
};

export const notice_stale_title_never = /** @type {(inputs: Notice_Stale_Title_NeverInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not updated · never connected`)
};

export const notice_stale_title_prior = /** @type {(inputs: Notice_Stale_Title_PriorInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Stale · last OK ${i?.clock}`)
};

export const notice_stale_with_err = /** @type {(inputs: Notice_Stale_With_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.lead}: ${i?.err}`)
};

export const notice_update_check_done = /** @type {(inputs: Notice_Update_Check_DoneInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Update check complete`)
};

export const notice_update_check_failed = /** @type {(inputs: Notice_Update_Check_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Update check failed`)
};

export const policy_action_deep_effort = /** @type {(inputs: Policy_Action_Deep_EffortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Deep · ${i?.effort}`)
};

export const policy_action_fast_effort = /** @type {(inputs: Policy_Action_Fast_EffortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Fast · ${i?.effort}`)
};

export const policy_action_human = /** @type {(inputs: Policy_Action_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Human`)
};

export const policy_action_no_model = /** @type {(inputs: Policy_Action_No_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No model`)
};

export const policy_action_skip = /** @type {(inputs: Policy_Action_SkipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Skip review`)
};

export const policy_action_standard = /** @type {(inputs: Policy_Action_StandardInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Review`)
};

export const policy_action_standard_effort = /** @type {(inputs: Policy_Action_Standard_EffortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Review · ${i?.effort}`)
};

export const policy_cond_and = /** @type {(inputs: Policy_Cond_AndInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` & `)
};

export const policy_cond_custom = /** @type {(inputs: Policy_Cond_CustomInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom condition`)
};

export const policy_cond_default = /** @type {(inputs: Policy_Cond_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`All other code changes (default)`)
};

export const policy_cond_docs_only = /** @type {(inputs: Policy_Cond_Docs_OnlyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Docs or changesets only`)
};

export const policy_cond_event_arbitrate = /** @type {(inputs: Policy_Cond_Event_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Arbitration`)
};

export const policy_cond_event_decide = /** @type {(inputs: Policy_Cond_Event_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decision`)
};

export const policy_cond_event_other = /** @type {(inputs: Policy_Cond_Event_OtherInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Event: ${i?.event}`)
};

export const policy_cond_event_plan = /** @type {(inputs: Policy_Cond_Event_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan review`)
};

export const policy_cond_event_review = /** @type {(inputs: Policy_Cond_Event_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Code review`)
};

export const policy_cond_key_paths = /** @type {(inputs: Policy_Cond_Key_PathsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Touches critical paths`)
};

export const policy_cond_lines_eq = /** @type {(inputs: Policy_Cond_Lines_EqInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`equals`)
};

export const policy_cond_lines_gt = /** @type {(inputs: Policy_Cond_Lines_GtInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`>`)
};

export const policy_cond_lines_gte = /** @type {(inputs: Policy_Cond_Lines_GteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`>=`)
};

export const policy_cond_lines_lt = /** @type {(inputs: Policy_Cond_Lines_LtInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`<`)
};

export const policy_cond_lines_lte = /** @type {(inputs: Policy_Cond_Lines_LteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`<=`)
};

export const policy_cond_lines_other = /** @type {(inputs: Policy_Cond_Lines_OtherInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Changed lines ${i?.expr}`)
};

export const policy_cond_lines_spec = /** @type {(inputs: Policy_Cond_Lines_SpecInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Diff ${i?.op} ${i?.count} lines`)
};

export const policy_cond_model_hint = /** @type {(inputs: Policy_Cond_Model_HintInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Model: ${i?.model}`)
};

export const policy_cond_paths_only = /** @type {(inputs: Policy_Cond_Paths_OnlyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Specified paths only`)
};

export const policy_cond_risk_l0 = /** @type {(inputs: Policy_Cond_Risk_L0Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Low-risk change (L0)`)
};

export const policy_cond_risk_l1 = /** @type {(inputs: Policy_Cond_Risk_L1Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Medium-risk change (L1)`)
};

export const policy_cond_risk_l2 = /** @type {(inputs: Policy_Cond_Risk_L2Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`High-risk change (L2 red line)`)
};

export const policy_cond_risk_other = /** @type {(inputs: Policy_Cond_Risk_OtherInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Risk level ${i?.risk}`)
};

export const policy_err_max_lt_arb = /** @type {(inputs: Policy_Err_Max_Lt_ArbInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Max rounds cannot be less than auto-arbitrate rounds`)
};

export const policy_err_oracle_model = /** @type {(inputs: Policy_Err_Oracle_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Every Oracle candidate needs a model`)
};

export const policy_err_positive_int = /** @type {(inputs: Policy_Err_Positive_IntInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Rounds and token thresholds must be positive integers`)
};

export const policy_err_reviewer_model = /** @type {(inputs: Policy_Err_Reviewer_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Every Reviewer candidate needs a model`)
};

export const policy_family_any = /** @type {(inputs: Policy_Family_AnyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Any family`)
};

export const policy_family_prefer = /** @type {(inputs: Policy_Family_PreferInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Prefer cross`)
};

export const policy_family_require = /** @type {(inputs: Policy_Family_RequireInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Require cross`)
};

export const policy_kind_alias = /** @type {(inputs: Policy_Kind_AliasInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Latest`)
};

export const policy_kind_group = /** @type {(inputs: Policy_Kind_GroupInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Router`)
};

export const quota_degraded_hint = /** @type {(inputs: Quota_Degraded_HintInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.window} ${i?.pct}%, skip preferred`)
};

export const quota_exhausted_hint = /** @type {(inputs: Quota_Exhausted_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quota exhausted`)
};

export const quota_line_5h = /** @type {(inputs: Quota_Line_5hInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`5h left ${i?.pct}%${i?.tag}`)
};

export const quota_line_monthly = /** @type {(inputs: Quota_Line_MonthlyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Monthly left ${i?.pct}%${i?.tag}`)
};

export const quota_line_weekly = /** @type {(inputs: Quota_Line_WeeklyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Weekly left ${i?.pct}%${i?.tag}`)
};

export const quota_no_data = /** @type {(inputs: Quota_No_DataInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No quota data (pass by default)`)
};

export const quota_opt_below = /** @type {(inputs: Quota_Opt_BelowInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.prefix} < ${i?.pct}%`)
};

export const quota_opt_unlimited = /** @type {(inputs: Quota_Opt_UnlimitedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.prefix} unlimited`)
};

export const quota_prefix_5h = /** @type {(inputs: Quota_Prefix_5hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`5h`)
};

export const quota_prefix_weekly = /** @type {(inputs: Quota_Prefix_WeeklyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Weekly`)
};

export const quota_refresh_label = /** @type {(inputs: Quota_Refresh_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Refresh quotas`)
};

export const quota_refresh_tip = /** @type {(inputs: Quota_Refresh_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Re-read remaining quotas per Agent`)
};

export const quota_section_desc = /** @type {(inputs: Quota_Section_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Skip an Agent when any window drops below its threshold`)
};

export const quota_section_title = /** @type {(inputs: Quota_Section_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quota Floor`)
};

export const quota_select_5h_aria = /** @type {(inputs: Quota_Select_5h_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} 5h quota threshold`)
};

export const quota_select_weekly_aria = /** @type {(inputs: Quota_Select_Weekly_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} weekly quota threshold`)
};

export const quota_short_5h = /** @type {(inputs: Quota_Short_5hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`5h left`)
};

export const quota_short_weekly = /** @type {(inputs: Quota_Short_WeeklyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Weekly left`)
};

export const quota_skeleton_label = /** @type {(inputs: Quota_Skeleton_LabelInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Loading ${i?.agent} quota`)
};

export const quota_stale_token = /** @type {(inputs: Quota_Stale_TokenInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Login token expired — run once to refresh`)
};

export const quota_summary_many = /** @type {(inputs: Quota_Summary_ManyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} agents configured`)
};

export const quota_summary_unlimited = /** @type {(inputs: Quota_Summary_UnlimitedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unlimited`)
};

export const quota_summary_weekly_short = /** @type {(inputs: Quota_Summary_Weekly_ShortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`wk<${i?.pct}%`)
};

export const quota_tag_below = /** @type {(inputs: Quota_Tag_BelowInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` (low)`)
};

export const quota_tag_exhausted = /** @type {(inputs: Quota_Tag_ExhaustedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` (exhausted)`)
};

export const quota_unavailable = /** @type {(inputs: Quota_UnavailableInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Quota unavailable`)
};

export const rubrics_baseline_always = /** @type {(inputs: Rubrics_Baseline_AlwaysInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Always on`)
};

export const rubrics_baseline_title = /** @type {(inputs: Rubrics_Baseline_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Core baseline · Read-only gate & noise filter`)
};

export const rubrics_builtin_decide_premortem_desc = /** @type {(inputs: Rubrics_Builtin_Decide_Premortem_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Verify intent, prefer reversible options, and test rollback first`)
};

export const rubrics_builtin_decide_premortem_title = /** @type {(inputs: Rubrics_Builtin_Decide_Premortem_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Ensure decisions roll back`)
};

export const rubrics_builtin_lean_diff_desc = /** @type {(inputs: Rubrics_Builtin_Lean_Diff_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Flag dead code, extra abstractions, and duplicate helpers`)
};

export const rubrics_builtin_lean_diff_title = /** @type {(inputs: Rubrics_Builtin_Lean_Diff_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Avoid over-engineering`)
};

export const rubrics_builtin_new_comments_desc = /** @type {(inputs: Rubrics_Builtin_New_Comments_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Flag redundant, obsolete, or workaround comments in new code`)
};

export const rubrics_builtin_new_comments_title = /** @type {(inputs: Rubrics_Builtin_New_Comments_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Trim noisy comments`)
};

export const rubrics_builtin_plan_sharpen_desc = /** @type {(inputs: Rubrics_Builtin_Plan_Sharpen_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Require minimal scope, real file citations, and concrete checks`)
};

export const rubrics_builtin_plan_sharpen_title = /** @type {(inputs: Rubrics_Builtin_Plan_Sharpen_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Keep plans lean & testable`)
};

export const rubrics_created_notice = /** @type {(inputs: Rubrics_Created_NoticeInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Created rubric template ${i?.id}`)
};

export const rubrics_empty_custom = /** @type {(inputs: Rubrics_Empty_CustomInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No custom rubrics found in .owlgate/rubrics/ or ~/.config/owlgate/rubrics/`)
};

export const rubrics_enforcement_advisory = /** @type {(inputs: Rubrics_Enforcement_AdvisoryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Advisory`)
};

export const rubrics_enforcement_blocking = /** @type {(inputs: Rubrics_Enforcement_BlockingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Blocking`)
};

export const rubrics_enforcement_label = /** @type {(inputs: Rubrics_Enforcement_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Enforcement`)
};

export const rubrics_enforcement_off = /** @type {(inputs: Rubrics_Enforcement_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Off`)
};

export const rubrics_group_custom = /** @type {(inputs: Rubrics_Group_CustomInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom · repo/* · user/*`)
};

export const rubrics_group_oracle = /** @type {(inputs: Rubrics_Group_OracleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Oracle · Plan & Decide`)
};

export const rubrics_group_reviewer = /** @type {(inputs: Rubrics_Group_ReviewerInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reviewer · Code review`)
};

export const rubrics_meta_paths = /** @type {(inputs: Rubrics_Meta_PathsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Paths: ${i?.paths}`)
};

export const rubrics_meta_paths_nondiff = /** @type {(inputs: Rubrics_Meta_Paths_NondiffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Paths: ignored on Plan/Decide`)
};

export const rubrics_meta_roles_tokens = /** @type {(inputs: Rubrics_Meta_Roles_TokensInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Roles: ${i?.roles} · ${i?.tokens} tok`)
};

export const rubrics_meta_source = /** @type {(inputs: Rubrics_Meta_SourceInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Source: ${i?.path}`)
};

export const rubrics_new_create = /** @type {(inputs: Rubrics_New_CreateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Create`)
};

export const rubrics_new_placeholder = /** @type {(inputs: Rubrics_New_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Rubric slug (e.g. sql-safety)`)
};

export const rubrics_new_template = /** @type {(inputs: Rubrics_New_TemplateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`+ New rubric template`)
};

export const rubrics_open_file = /** @type {(inputs: Rubrics_Open_FileInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Open file`)
};

export const rubrics_over_budget = /** @type {(inputs: Rubrics_Over_BudgetInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Active rubrics exceed stage token budget (${i?.tokens}/${i?.max} tok)`)
};

export const rubrics_override_indicator = /** @type {(inputs: Rubrics_Override_IndicatorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Override`)
};

export const rubrics_precheck_tag = /** @type {(inputs: Rubrics_Precheck_TagInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Pre-scan`)
};

export const rubrics_remote_create_unsupported = /** @type {(inputs: Rubrics_Remote_Create_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Creating rubric templates is only supported on the local host`)
};

export const rubrics_remote_local_only = /** @type {(inputs: Rubrics_Remote_Local_OnlyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Available on local host only`)
};

export const rubrics_source_builtin = /** @type {(inputs: Rubrics_Source_BuiltinInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Built-in`)
};

export const rubrics_source_global = /** @type {(inputs: Rubrics_Source_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Global`)
};

export const rubrics_source_repo = /** @type {(inputs: Rubrics_Source_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Repo`)
};

export const rubrics_stage_arbitrate = /** @type {(inputs: Rubrics_Stage_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Arbitrate`)
};

export const rubrics_stage_decide = /** @type {(inputs: Rubrics_Stage_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decide`)
};

export const rubrics_stage_plan = /** @type {(inputs: Rubrics_Stage_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan`)
};

export const rubrics_stage_review = /** @type {(inputs: Rubrics_Stage_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Review`)
};

export const rubrics_summary = /** @type {(inputs: Rubrics_SummaryInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.active} active · ${i?.tokens}/${i?.max} tok`)
};

export const rubrics_summary_empty = /** @type {(inputs: Rubrics_Summary_EmptyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`None active · 0/${i?.max} tok`)
};

export const rubrics_title = /** @type {(inputs: Rubrics_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Rubrics`)
};

export const scope_host = /** @type {(inputs: Scope_HostInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Host`)
};

export const scope_project = /** @type {(inputs: Scope_ProjectInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Project`)
};

export const scope_worktree = /** @type {(inputs: Scope_WorktreeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Worktree`)
};

export const settings_add_candidate = /** @type {(inputs: Settings_Add_CandidateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Add candidate`)
};

export const settings_back_timeline = /** @type {(inputs: Settings_Back_TimelineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`← Timeline`)
};

export const settings_badge_desc_emoji = /** @type {(inputs: Settings_Badge_Desc_EmojiInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan 💡 · Review 🔦 · Arbitrate 🧭 · Human ❗ (auto-prefixed to worktree title, restored when done)`)
};

export const settings_badge_desc_minimal = /** @type {(inputs: Settings_Badge_Desc_MinimalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan ◇ · Review ◎ · Arbitrate ◈ · Human ❗ (auto-prefixed to worktree title, restored when done; CLI minimal style)`)
};

export const settings_badge_desc_text = /** @type {(inputs: Settings_Badge_Desc_TextInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan [Plan] · Review [Rev] · Arbitrate [Arb] · Human [Human] (auto-prefixed to worktree title, restored when done; CLI text style)`)
};

export const settings_badge_info_label = /** @type {(inputs: Settings_Badge_Info_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Worktree status badge help`)
};

export const settings_badge_title = /** @type {(inputs: Settings_Badge_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Worktree status badge`)
};

export const settings_cand_cached_catalog = /** @type {(inputs: Settings_Cand_Cached_CatalogInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Cached catalog`)
};

export const settings_cand_current_cfg = /** @type {(inputs: Settings_Cand_Current_CfgInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Current setting`)
};

export const settings_cand_delete_aria = /** @type {(inputs: Settings_Cand_Delete_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Remove ${i?.role} candidate ${i?.index}`)
};

export const settings_cand_delete_tip = /** @type {(inputs: Settings_Cand_Delete_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Remove candidate`)
};

export const settings_cand_effort = /** @type {(inputs: Settings_Cand_EffortInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Effort`)
};

export const settings_cand_family_aria = /** @type {(inputs: Settings_Cand_Family_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} cross-family policy`)
};

export const settings_cand_list_aria = /** @type {(inputs: Settings_Cand_List_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} candidate ${i?.index}`)
};

export const settings_cand_loading_models = /** @type {(inputs: Settings_Cand_Loading_ModelsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading models…`)
};

export const settings_cand_model_id_aria = /** @type {(inputs: Settings_Cand_Model_Id_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} candidate ${i?.index} model ID`)
};

export const settings_cand_model_placeholder = /** @type {(inputs: Settings_Cand_Model_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Enter model name (e.g. gpt-6.2-astra)`)
};

export const settings_cand_move_down_aria = /** @type {(inputs: Settings_Cand_Move_Down_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Move ${i?.role} candidate ${i?.index} down`)
};

export const settings_cand_move_down_tip = /** @type {(inputs: Settings_Cand_Move_Down_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Move down`)
};

export const settings_cand_move_up_aria = /** @type {(inputs: Settings_Cand_Move_Up_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Move ${i?.role} candidate ${i?.index} up`)
};

export const settings_cand_move_up_tip = /** @type {(inputs: Settings_Cand_Move_Up_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Move up`)
};

export const settings_cand_no_match = /** @type {(inputs: Settings_Cand_No_MatchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No matching models`)
};

export const settings_cand_options_aria = /** @type {(inputs: Settings_Cand_Options_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} candidate ${i?.index} available models`)
};

export const settings_cand_pick_model = /** @type {(inputs: Settings_Cand_Pick_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Select model`)
};

export const settings_cand_picker_close_aria = /** @type {(inputs: Settings_Cand_Picker_Close_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Close model picker`)
};

export const settings_cand_primary = /** @type {(inputs: Settings_Cand_PrimaryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Primary`)
};

export const settings_cand_refresh_models_aria = /** @type {(inputs: Settings_Cand_Refresh_Models_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Refresh model catalog`)
};

export const settings_cand_refresh_models_tip = /** @type {(inputs: Settings_Cand_Refresh_Models_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reload model catalog`)
};

export const settings_cand_search_aria = /** @type {(inputs: Settings_Cand_Search_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Search models for ${i?.role} candidate ${i?.index}`)
};

export const settings_cand_search_placeholder = /** @type {(inputs: Settings_Cand_Search_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Search all agents and models…`)
};

export const settings_cand_subtitle = /** @type {(inputs: Settings_Cand_SubtitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Picks first available in order`)
};

export const settings_cand_unavail_catalog = /** @type {(inputs: Settings_Cand_Unavail_CatalogInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Catalog unavailable`)
};

export const settings_cand_unavail_host = /** @type {(inputs: Settings_Cand_Unavail_HostInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not installed on host`)
};

export const settings_cand_unavail_renewal = /** @type {(inputs: Settings_Cand_Unavail_RenewalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Login renewal due`)
};

export const settings_cand_unavail_signed_out = /** @type {(inputs: Settings_Cand_Unavail_Signed_OutInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not signed in`)
};

export const settings_clear_overrides = /** @type {(inputs: Settings_Clear_OverridesInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Clear overrides`)
};

export const settings_discard_btn = /** @type {(inputs: Settings_Discard_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Discard`)
};

export const settings_discard_prompt = /** @type {(inputs: Settings_Discard_PromptInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unsaved edits in current scope. Discard?`)
};

export const settings_editing_repo = /** @type {(inputs: Settings_Editing_RepoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Editing: ${i?.name}`)
};

export const settings_global_default = /** @type {(inputs: Settings_Global_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Global default`)
};

export const settings_inherit_all = /** @type {(inputs: Settings_Inherit_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Inherits all from global default`)
};

export const settings_inherit_default = /** @type {(inputs: Settings_Inherit_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Default`)
};

export const settings_inherit_global = /** @type {(inputs: Settings_Inherit_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Global`)
};

export const settings_loading_policy = /** @type {(inputs: Settings_Loading_PolicyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading policy`)
};

export const settings_loading_title = /** @type {(inputs: Settings_Loading_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading settings`)
};

export const settings_loop_arb_label = /** @type {(inputs: Settings_Loop_Arb_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Auto-arbitrate (rounds)`)
};

export const settings_loop_desc = /** @type {(inputs: Settings_Loop_DescInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Arbitrate via Oracle after ${i?.arb} consecutive blocks (max ${i?.max} rounds); rotate session every ${i?.rotRounds} rounds or ${i?.rotTokens} tokens.`)
};

export const settings_loop_max_label = /** @type {(inputs: Settings_Loop_Max_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Max rounds`)
};

export const settings_loop_rot_rounds_label = /** @type {(inputs: Settings_Loop_Rot_Rounds_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Rotate every (rounds)`)
};

export const settings_loop_rot_tokens_label = /** @type {(inputs: Settings_Loop_Rot_Tokens_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Rotate tokens`)
};

export const settings_loop_summary = /** @type {(inputs: Settings_Loop_SummaryInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Arb ${i?.arb} · Max ${i?.max}`)
};

export const settings_loop_title = /** @type {(inputs: Settings_Loop_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loop & Rotation`)
};

export const settings_no_models_warn = /** @type {(inputs: Settings_No_Models_WarnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No models loaded. See Diagnostics under "Host & System".`)
};

export const settings_oracle_desc = /** @type {(inputs: Settings_Oracle_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan · Decide · Arbitrate`)
};

export const settings_override_count = /** @type {(inputs: Settings_Override_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} repo override(s); rest inherit global`)
};

export const settings_override_repo = /** @type {(inputs: Settings_Override_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Repo override`)
};

export const settings_picker_cached_hint = /** @type {(inputs: Settings_Picker_Cached_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Showing cached models; refresh to retry.`)
};

export const settings_picker_signed_out = /** @type {(inputs: Settings_Picker_Signed_OutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} is signed out. Sign in, then refresh.`)
};

export const settings_picker_stale_token = /** @type {(inputs: Settings_Picker_Stale_TokenInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} login token expired. Run ${i?.cmd} once in a terminal, then refresh.`)
};

export const settings_picker_unavail_hint = /** @type {(inputs: Settings_Picker_Unavail_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Catalog unavailable; refresh to retry.`)
};

export const settings_promoted_ok = /** @type {(inputs: Settings_Promoted_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Promoted to global default and cleared repo override`)
};

export const settings_repo_label = /** @type {(inputs: Settings_Repo_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`This repo`)
};

export const settings_repo_named = /** @type {(inputs: Settings_Repo_NamedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Repo ${i?.name}`)
};

export const settings_repo_override_badge = /** @type {(inputs: Settings_Repo_Override_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Override ↺`)
};

export const settings_repo_override_opt = /** @type {(inputs: Settings_Repo_Override_OptInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.name} (overrides)`)
};

export const settings_repo_override_reset_dirty_tip = /** @type {(inputs: Settings_Repo_Override_Reset_Dirty_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Save or discard current edits first`)
};

export const settings_repo_override_reset_tip = /** @type {(inputs: Settings_Repo_Override_Reset_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reset to inherit global default`)
};

export const settings_reviewer_desc = /** @type {(inputs: Settings_Reviewer_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Code review`)
};

export const settings_scope_label = /** @type {(inputs: Settings_Scope_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Scope`)
};

export const settings_switch_repo = /** @type {(inputs: Settings_Switch_RepoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Switch to ${i?.name}`)
};

export const settings_tab_policy = /** @type {(inputs: Settings_Tab_PolicyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Policy`)
};

export const settings_tab_policy_dirty = /** @type {(inputs: Settings_Tab_Policy_DirtyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Policy •`)
};

export const settings_tab_system = /** @type {(inputs: Settings_Tab_SystemInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Host & System`)
};

export const settings_title = /** @type {(inputs: Settings_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Settings`)
};

export const settings_title_dirty = /** @type {(inputs: Settings_Title_DirtyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Settings •`)
};

export const settings_unset_ok = /** @type {(inputs: Settings_Unset_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Restored global inheritance`)
};

export const status_approve = /** @type {(inputs: Status_ApproveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Approve`)
};

export const status_block = /** @type {(inputs: Status_BlockInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Block`)
};

export const status_decided = /** @type {(inputs: Status_DecidedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decided`)
};

export const status_decided_opt = /** @type {(inputs: Status_Decided_OptInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Chose ${i?.option}`)
};

export const status_error = /** @type {(inputs: Status_ErrorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Error`)
};

export const status_human = /** @type {(inputs: Status_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Human`)
};

export const status_idle = /** @type {(inputs: Status_IdleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No runs`)
};

export const status_pass = /** @type {(inputs: Status_PassInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Pass`)
};

export const status_revise = /** @type {(inputs: Status_ReviseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Revise`)
};

export const status_ruled = /** @type {(inputs: Status_RuledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Ruled`)
};

export const status_running = /** @type {(inputs: Status_RunningInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Running`)
};

export const status_skipped = /** @type {(inputs: Status_SkippedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Skipped`)
};

export const status_tampered = /** @type {(inputs: Status_TamperedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Tampered`)
};

export const statusbar_delegated = /** @type {(inputs: Statusbar_DelegatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · Delegated`)
};

export const statusbar_disconnected = /** @type {(inputs: Statusbar_DisconnectedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · Disconnected`)
};

export const statusbar_human_many = /** @type {(inputs: Statusbar_Human_ManyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.count} Human`)
};

export const statusbar_human_one = /** @type {(inputs: Statusbar_Human_OneInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · Human`)
};

export const statusbar_offline = /** @type {(inputs: Statusbar_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · Offline`)
};

export const statusbar_paused = /** @type {(inputs: Statusbar_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · Paused`)
};

export const statusbar_resting_pill = /** @type {(inputs: Statusbar_Resting_PillInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` · Delegated`)
};

export const statusbar_resting_suffix = /** @type {(inputs: Statusbar_Resting_SuffixInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` · Delegated`)
};

export const statusbar_running_many = /** @type {(inputs: Statusbar_Running_ManyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.count} running${i?.resting}`)
};

export const statusbar_running_more = /** @type {(inputs: Statusbar_Running_MoreInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`· +${i?.count} more running`)
};

export const statusbar_running_one = /** @type {(inputs: Statusbar_Running_OneInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.stage}${i?.resting}`)
};

export const statusbar_running_primary_plus = /** @type {(inputs: Statusbar_Running_Primary_PlusInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.stage} (+${i?.extra})${i?.resting}`)
};

export const statusbar_stage_arbitrate = /** @type {(inputs: Statusbar_Stage_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Arbitrating`)
};

export const statusbar_stage_decide = /** @type {(inputs: Statusbar_Stage_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Deciding`)
};

export const statusbar_stage_plan = /** @type {(inputs: Statusbar_Stage_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Planning`)
};

export const statusbar_stage_plan_round = /** @type {(inputs: Statusbar_Stage_Plan_RoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Planning R${i?.round}`)
};

export const statusbar_stage_review = /** @type {(inputs: Statusbar_Stage_ReviewInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Reviewing R${i?.round}`)
};

export const statusbar_stage_running = /** @type {(inputs: Statusbar_Stage_RunningInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Running`)
};

export const statusbar_tip_active = /** @type {(inputs: Statusbar_Tip_ActiveInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}): Active — click to toggle sidebar`)
};

export const statusbar_tip_cli_missing = /** @type {(inputs: Statusbar_Tip_Cli_MissingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}): CLI not installed — click to toggle sidebar`)
};

export const statusbar_tip_default = /** @type {(inputs: Statusbar_Tip_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate: click to toggle sidebar`)
};

export const statusbar_tip_delegated = /** @type {(inputs: Statusbar_Tip_DelegatedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}): Delegated${i?.rem} — click to toggle sidebar`)
};

export const statusbar_tip_delegated_rem = /** @type {(inputs: Statusbar_Tip_Delegated_RemInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (` (${i?.rem} left)`)
};

export const statusbar_tip_human = /** @type {(inputs: Statusbar_Tip_HumanInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}${i?.resting}): ${i?.count} worktree(s) need human attention — click to toggle sidebar`)
};

export const statusbar_tip_offline = /** @type {(inputs: Statusbar_Tip_OfflineInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}): Host offline — click to toggle sidebar`)
};

export const statusbar_tip_paused = /** @type {(inputs: Statusbar_Tip_PausedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}): Dispatch paused — click to toggle sidebar`)
};

export const statusbar_tip_running_footer = /** @type {(inputs: Statusbar_Tip_Running_FooterInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Click to toggle sidebar`)
};

export const statusbar_tip_running_head = /** @type {(inputs: Statusbar_Tip_Running_HeadInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}${i?.resting}): ${i?.count} gate(s) running`)
};

export const statusbar_tip_running_inline = /** @type {(inputs: Statusbar_Tip_Running_InlineInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate (${i?.host}${i?.resting}): ${i?.count} gate(s) running — click to toggle sidebar`)
};

export const step_arbitrate = /** @type {(inputs: Step_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Arbitrate`)
};

export const step_decide = /** @type {(inputs: Step_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decide`)
};

export const step_plan = /** @type {(inputs: Step_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plan`)
};

export const step_review = /** @type {(inputs: Step_ReviewInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Review R${i?.round}`)
};

export const step_running_arbitrate = /** @type {(inputs: Step_Running_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Arbitrating`)
};

export const step_running_decide = /** @type {(inputs: Step_Running_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Deciding`)
};

export const step_running_plan = /** @type {(inputs: Step_Running_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reviewing plan`)
};

export const step_running_review = /** @type {(inputs: Step_Running_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reviewing`)
};

export const system_channel_in_process = /** @type {(inputs: System_Channel_In_ProcessInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`In-process`)
};

export const system_channel_orca_sub = /** @type {(inputs: System_Channel_Orca_SubInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`orca subprocess`)
};

export const system_channel_spawns = /** @type {(inputs: System_Channel_SpawnsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.kind} (${i?.spawns} proc/call)`)
};

export const system_check_update = /** @type {(inputs: System_Check_UpdateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Check updates`)
};

export const system_checking_update = /** @type {(inputs: System_Checking_UpdateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Checking…`)
};

export const system_cli_newer_badge = /** @type {(inputs: System_Cli_Newer_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI newer`)
};

export const system_cli_newer_text = /** @type {(inputs: System_Cli_Newer_TextInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`v${i?.cli} (newer than plugin v${i?.plugin})`)
};

export const system_cli_not_installed = /** @type {(inputs: System_Cli_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not installed`)
};

export const system_cli_outdated_badge = /** @type {(inputs: System_Cli_Outdated_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Outdated`)
};

export const system_cli_path_copied = /** @type {(inputs: System_Cli_Path_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI path copied`)
};

export const system_cli_path_copy_aria = /** @type {(inputs: System_Cli_Path_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy CLI path`)
};

export const system_cli_up_to_date_badge = /** @type {(inputs: System_Cli_Up_To_Date_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Up to date`)
};

export const system_conn_channel = /** @type {(inputs: System_Conn_ChannelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Channel`)
};

export const system_conn_host = /** @type {(inputs: System_Conn_HostInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Host`)
};

export const system_conn_last_contact = /** @type {(inputs: System_Conn_Last_ContactInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Last sync`)
};

export const system_conn_last_contact_skeleton = /** @type {(inputs: System_Conn_Last_Contact_SkeletonInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading last contact time`)
};

export const system_conn_latency = /** @type {(inputs: System_Conn_LatencyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Latency`)
};

export const system_conn_latency_local = /** @type {(inputs: System_Conn_Latency_LocalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Local`)
};

export const system_conn_latency_reading = /** @type {(inputs: System_Conn_Latency_ReadingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading latency`)
};

export const system_conn_latency_stats = /** @type {(inputs: System_Conn_Latency_StatsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Last ${i?.last} · Med ${i?.med}`)
};

export const system_conn_offline = /** @type {(inputs: System_Conn_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Offline`)
};

export const system_conn_ok = /** @type {(inputs: System_Conn_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Healthy`)
};

export const system_conn_ping = /** @type {(inputs: System_Conn_PingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Ping`)
};

export const system_conn_ping_failed = /** @type {(inputs: System_Conn_Ping_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Ping failed`)
};

export const system_conn_ping_failed_detail = /** @type {(inputs: System_Conn_Ping_Failed_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Ping failed: ${i?.detail}`)
};

export const system_conn_pinging = /** @type {(inputs: System_Conn_PingingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Pinging…`)
};

export const system_conn_stale_last = /** @type {(inputs: System_Conn_Stale_LastInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Not updated · last sync ${i?.clock}`)
};

export const system_conn_stale_never = /** @type {(inputs: System_Conn_Stale_NeverInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Not updated · never connected`)
};

export const system_conn_title = /** @type {(inputs: System_Conn_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Connection`)
};

export const system_diag_clear_aria = /** @type {(inputs: System_Diag_Clear_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Clear logs`)
};

export const system_diag_clear_tip = /** @type {(inputs: System_Diag_Clear_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Clear current host logs`)
};

export const system_diag_copied = /** @type {(inputs: System_Diag_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Logs copied to clipboard`)
};

export const system_diag_desc = /** @type {(inputs: System_Diag_DescInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} entries${i?.warns} · newest first`)
};

export const system_diag_desc_empty = /** @type {(inputs: System_Diag_Desc_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No logs yet`)
};

export const system_diag_desc_warns = /** @type {(inputs: System_Diag_Desc_WarnsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (` · ${i?.count} warning(s)`)
};

export const system_diag_export_failed = /** @type {(inputs: System_Diag_Export_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to export logs`)
};

export const system_diag_export_failed_detail = /** @type {(inputs: System_Diag_Export_Failed_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Export failed: ${i?.detail}`)
};

export const system_diag_exported = /** @type {(inputs: System_Diag_ExportedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Logs exported to ${i?.path}`)
};

export const system_diag_exported_name = /** @type {(inputs: System_Diag_Exported_NameInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Logs exported (${i?.name})`)
};

export const system_diag_refresh_aria = /** @type {(inputs: System_Diag_Refresh_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Refresh logs`)
};

export const system_diag_title = /** @type {(inputs: System_Diag_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Diagnostics`)
};

export const system_env_desc_counts = /** @type {(inputs: System_Env_Desc_CountsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Policy paths · ${i?.count} models`)
};

export const system_env_desc_default = /** @type {(inputs: System_Env_Desc_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Policy paths & model catalog`)
};

export const system_env_global_copied = /** @type {(inputs: System_Env_Global_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Global policy path copied`)
};

export const system_env_global_copy_aria = /** @type {(inputs: System_Env_Global_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy global policy path`)
};

export const system_env_global_empty = /** @type {(inputs: System_Env_Global_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Unset (built-in default)`)
};

export const system_env_global_label = /** @type {(inputs: System_Env_Global_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Global policy`)
};

export const system_env_last_fetch = /** @type {(inputs: System_Env_Last_FetchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Last fetched`)
};

export const system_env_model_count = /** @type {(inputs: System_Env_Model_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count}`)
};

export const system_env_model_label = /** @type {(inputs: System_Env_Model_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Models`)
};

export const system_env_repo_copied = /** @type {(inputs: System_Env_Repo_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Repo policy path copied`)
};

export const system_env_repo_copy_aria = /** @type {(inputs: System_Env_Repo_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy repo policy path`)
};

export const system_env_repo_empty = /** @type {(inputs: System_Env_Repo_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No override`)
};

export const system_env_repo_label = /** @type {(inputs: System_Env_Repo_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Repo override`)
};

export const system_env_title = /** @type {(inputs: System_Env_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Environment`)
};

export const system_env_warnings_count = /** @type {(inputs: System_Env_Warnings_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count}`)
};

export const system_env_warnings_label = /** @type {(inputs: System_Env_Warnings_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Warnings`)
};

export const system_follow_workspace = /** @type {(inputs: System_Follow_WorkspaceInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Follow Orca active host`)
};

export const system_footer_cli_missing = /** @type {(inputs: System_Footer_Cli_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI missing`)
};

export const system_footer_install_tip = /** @type {(inputs: System_Footer_Install_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Install CLI v${i?.version}`)
};

export const system_footer_plugin_cli = /** @type {(inputs: System_Footer_Plugin_CliInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Plugin v${i?.plugin} · CLI v${i?.cli}`)
};

export const system_footer_upgrade_tip = /** @type {(inputs: System_Footer_Upgrade_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Upgrade CLI to v${i?.version}`)
};

export const system_install_cli = /** @type {(inputs: System_Install_CliInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Install CLI`)
};

export const system_path_label = /** @type {(inputs: System_Path_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Path`)
};

export const system_plugin_label = /** @type {(inputs: System_Plugin_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Plugin`)
};

export const system_reinstall_cli = /** @type {(inputs: System_Reinstall_CliInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reinstall CLI`)
};

export const system_reinstalling = /** @type {(inputs: System_ReinstallingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reinstalling…`)
};

export const system_upgrade_cmd_copied = /** @type {(inputs: System_Upgrade_Cmd_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Upgrade command copied`)
};

export const system_upgrade_cmd_copy_aria = /** @type {(inputs: System_Upgrade_Cmd_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Copy upgrade command`)
};

export const system_upgrade_to = /** @type {(inputs: System_Upgrade_ToInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Upgrade to v${i?.version}`)
};

export const system_version_title = /** @type {(inputs: System_Version_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Version`)
};

export const timeline_advisories_count = /** @type {(inputs: Timeline_Advisories_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} tip(s)`)
};

export const timeline_all_pass = /** @type {(inputs: Timeline_All_PassInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`All passed`)
};

export const timeline_brief_open = /** @type {(inputs: Timeline_Brief_OpenInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.step} · ${i?.state} · ${i?.open} left`)
};

export const timeline_brief_pass_fixed = /** @type {(inputs: Timeline_Brief_Pass_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Pass · ${i?.count} fixed`)
};

export const timeline_brief_running = /** @type {(inputs: Timeline_Brief_RunningInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.step} · Running`)
};

export const timeline_brief_state = /** @type {(inputs: Timeline_Brief_StateInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.step} · ${i?.state}`)
};

export const timeline_btn_open = /** @type {(inputs: Timeline_Btn_OpenInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Open terminal`)
};

export const timeline_btn_opening = /** @type {(inputs: Timeline_Btn_OpeningInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Opening…`)
};

export const timeline_btn_resume = /** @type {(inputs: Timeline_Btn_ResumeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Resume · restarts agent`)
};

export const timeline_btn_resuming = /** @type {(inputs: Timeline_Btn_ResumingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Resuming…`)
};

export const timeline_count_blocked = /** @type {(inputs: Timeline_Count_BlockedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} blocked`)
};

export const timeline_count_human = /** @type {(inputs: Timeline_Count_HumanInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} human`)
};

export const timeline_count_passed = /** @type {(inputs: Timeline_Count_PassedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} passed`)
};

export const timeline_count_running = /** @type {(inputs: Timeline_Count_RunningInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} running`)
};

export const timeline_diff_branch = /** @type {(inputs: Timeline_Diff_BranchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`vs base`)
};

export const timeline_diff_clean = /** @type {(inputs: Timeline_Diff_CleanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Working tree clean`)
};

export const timeline_diff_files = /** @type {(inputs: Timeline_Diff_FilesInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.scope} · ${i?.files} file(s) ·`)
};

export const timeline_diff_label = /** @type {(inputs: Timeline_Diff_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Diff`)
};

export const timeline_diff_working = /** @type {(inputs: Timeline_Diff_WorkingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Uncommitted`)
};

export const timeline_dispute_prefix = /** @type {(inputs: Timeline_Dispute_PrefixInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Dispute: ${i?.text}`)
};

export const timeline_empty_hint_plan = /** @type {(inputs: Timeline_Empty_Hint_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Before schema or protocol edits, run`)
};

export const timeline_empty_preview_human = /** @type {(inputs: Timeline_Empty_Preview_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Next push requires human review`)
};

export const timeline_empty_preview_label = /** @type {(inputs: Timeline_Empty_Preview_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Preview for current diff`)
};

export const timeline_empty_preview_review = /** @type {(inputs: Timeline_Empty_Preview_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Next push triggers code review`)
};

export const timeline_empty_preview_skip = /** @type {(inputs: Timeline_Empty_Preview_SkipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Next push skips code review`)
};

export const timeline_empty_title = /** @type {(inputs: Timeline_Empty_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No gate runs yet`)
};

export const timeline_finding_advisory = /** @type {(inputs: Timeline_Finding_AdvisoryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Note`)
};

export const timeline_finding_overruled = /** @type {(inputs: Timeline_Finding_OverruledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Overruled`)
};

export const timeline_finding_resolved_round = /** @type {(inputs: Timeline_Finding_Resolved_RoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Fixed R${i?.round}`)
};

export const timeline_finding_upheld = /** @type {(inputs: Timeline_Finding_UpheldInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Upheld`)
};

export const timeline_fixed_badge = /** @type {(inputs: Timeline_Fixed_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Fixed`)
};

export const timeline_fixed_heading = /** @type {(inputs: Timeline_Fixed_HeadingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Verified ${i?.count} fix(es) this round`)
};

export const timeline_host_empty = /** @type {(inputs: Timeline_Host_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No gate runs on this host yet.`)
};

export const timeline_host_subtitle = /** @type {(inputs: Timeline_Host_SubtitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.projects} project(s) · ${i?.worktrees} worktree(s)`)
};

export const timeline_inline_advisories = /** @type {(inputs: Timeline_Inline_AdvisoriesInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`No blockers · ${i?.count} tip(s)`)
};

export const timeline_inline_all_fixed = /** @type {(inputs: Timeline_Inline_All_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} fixed`)
};

export const timeline_inline_open = /** @type {(inputs: Timeline_Inline_OpenInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.open} left`)
};

export const timeline_inline_open_fixed = /** @type {(inputs: Timeline_Inline_Open_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.open} left · ${i?.resolved} fixed`)
};

export const timeline_list_project_aria = /** @type {(inputs: Timeline_List_Project_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Project ${i?.name}`)
};

export const timeline_list_step_aria = /** @type {(inputs: Timeline_List_Step_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Step ${i?.label}`)
};

export const timeline_list_worktree_aria = /** @type {(inputs: Timeline_List_Worktree_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Worktree ${i?.name}`)
};

export const timeline_open_file_line_tip = /** @type {(inputs: Timeline_Open_File_Line_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Open ${i?.loc} (line ${i?.line}) in editor`)
};

export const timeline_open_file_tip = /** @type {(inputs: Timeline_Open_File_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Open ${i?.loc} in editor`)
};

export const timeline_pill_block = /** @type {(inputs: Timeline_Pill_BlockInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.short} Block`)
};

export const timeline_pill_block_count = /** @type {(inputs: Timeline_Pill_Block_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.short} ${i?.count} blk`)
};

export const timeline_project_empty = /** @type {(inputs: Timeline_Project_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No gate runs in this project yet.`)
};

export const timeline_project_subtitle = /** @type {(inputs: Timeline_Project_SubtitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} worktree(s) · today`)
};

export const timeline_rule_index = /** @type {(inputs: Timeline_Rule_IndexInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Rule #${i?.index}`)
};

export const timeline_ruling_prefix = /** @type {(inputs: Timeline_Ruling_PrefixInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Ruling: ${i?.text}`)
};

export const timeline_sev_blocker = /** @type {(inputs: Timeline_Sev_BlockerInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`High`)
};

export const timeline_sev_major = /** @type {(inputs: Timeline_Sev_MajorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Med`)
};

export const timeline_sev_minor = /** @type {(inputs: Timeline_Sev_MinorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Low`)
};

export const timeline_skeleton_steps = /** @type {(inputs: Timeline_Skeleton_StepsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading pipeline steps`)
};

export const timeline_skeleton_title = /** @type {(inputs: Timeline_Skeleton_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Loading gate timeline`)
};

export const timeline_snippet_fixed = /** @type {(inputs: Timeline_Snippet_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} fixed`)
};

export const timeline_snippet_fixed_found = /** @type {(inputs: Timeline_Snippet_Fixed_FoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.resolved} fixed · ${i?.raised} found`)
};

export const timeline_snippet_found = /** @type {(inputs: Timeline_Snippet_FoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} found`)
};

export const timeline_stale_never = /** @type {(inputs: Timeline_Stale_NeverInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Host offline · no prior successful sync`)
};

export const timeline_stale_prior = /** @type {(inputs: Timeline_Stale_PriorInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Stale · last OK ${i?.clock}`)
};

export const timeline_totals_issues = /** @type {(inputs: Timeline_Totals_IssuesInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Issues`)
};

export const timeline_totals_issues_clean = /** @type {(inputs: Timeline_Totals_Issues_CleanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Clean`)
};

export const timeline_totals_issues_fixed = /** @type {(inputs: Timeline_Totals_Issues_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} fixed`)
};

export const timeline_totals_issues_left = /** @type {(inputs: Timeline_Totals_Issues_LeftInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} left`)
};

export const timeline_totals_issues_left_sep = /** @type {(inputs: Timeline_Totals_Issues_Left_SepInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} left ·`)
};

export const timeline_totals_issues_tips = /** @type {(inputs: Timeline_Totals_Issues_TipsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`· ${i?.count} tip(s)`)
};

export const timeline_totals_time = /** @type {(inputs: Timeline_Totals_TimeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Time`)
};

export const timeline_totals_tokens = /** @type {(inputs: Timeline_Totals_TokensInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Tokens`)
};

export const timeline_trigger_prefix = /** @type {(inputs: Timeline_Trigger_PrefixInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Trigger: ${i?.text}`)
};

export const timeline_ungrouped = /** @type {(inputs: Timeline_UngroupedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Ungrouped`)
};

export const worker_cli_check_failed = /** @type {(inputs: Worker_Cli_Check_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Update check failed: ${i?.error}`)
};

export const worker_cli_check_missing = /** @type {(inputs: Worker_Cli_Check_MissingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Bundled CLI v${i?.plugin}; CLI not installed on this host`)
};

export const worker_cli_check_newer = /** @type {(inputs: Worker_Cli_Check_NewerInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`New version v${i?.latest} available (plugin v${i?.plugin}); update the plugin in Orca Plugins UI then sync CLI`)
};

export const worker_cli_check_sync = /** @type {(inputs: Worker_Cli_Check_SyncInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Bundled CLI v${i?.plugin} available to sync (current v${i?.current})`)
};

export const worker_cli_check_up_to_date = /** @type {(inputs: Worker_Cli_Check_Up_To_DateInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Up to date (v${i?.version})`)
};

export const worker_cli_install_failed = /** @type {(inputs: Worker_Cli_Install_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Local CLI install failed`)
};

export const worker_cli_preserved = /** @type {(inputs: Worker_Cli_PreservedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Preserved existing non-plugin CLI (${i?.path})`)
};

export const worker_cli_ready = /** @type {(inputs: Worker_Cli_ReadyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Local CLI ready (${i?.path})`)
};

export const worker_codex_trust_disabled = /** @type {(inputs: Worker_Codex_Trust_DisabledInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex hook explicitly disabled (not auto-enabled): ${i?.key}`)
};

export const worker_codex_trust_granted = /** @type {(inputs: Worker_Codex_Trust_GrantedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex hooks auto-trusted${i?.path}`)
};

export const worker_codex_trust_persisted_only = /** @type {(inputs: Worker_Codex_Trust_Persisted_OnlyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`written but unconfirmed: ${i?.key}`)
};

export const worker_codex_trust_recheck_failed = /** @type {(inputs: Worker_Codex_Trust_Recheck_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`re-check failed`)
};

export const worker_codex_trust_skipped = /** @type {(inputs: Worker_Codex_Trust_SkippedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex auto-trust skipped (${i?.reason}); run /hooks in Codex to confirm trust`)
};

export const worker_codex_trust_unchanged = /** @type {(inputs: Worker_Codex_Trust_UnchangedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Codex hooks already trusted`)
};

export const worker_codex_trust_unconfirmed = /** @type {(inputs: Worker_Codex_Trust_UnconfirmedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex auto-trust unconfirmed (${i?.reason}); run /hooks in Codex to inspect`)
};

export const worker_codex_trust_unknown_reason = /** @type {(inputs: Worker_Codex_Trust_Unknown_ReasonInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`unknown reason`)
};

export const worker_codex_trust_unresolved = /** @type {(inputs: Worker_Codex_Trust_UnresolvedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`unconfirmed: ${i?.key}`)
};

export const worker_config_empty = /** @type {(inputs: Worker_Config_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Config patch is empty.`)
};

export const worker_config_missing_repo = /** @type {(inputs: Worker_Config_Missing_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Select a repository worktree first.`)
};

export const worker_config_missing_repo_save = /** @type {(inputs: Worker_Config_Missing_Repo_SaveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Select a repository worktree before saving config.`)
};

export const worker_config_promote_empty = /** @type {(inputs: Worker_Config_Promote_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No fields specified to promote to global default.`)
};

export const worker_config_promote_failed = /** @type {(inputs: Worker_Config_Promote_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to promote to global default`)
};

export const worker_config_save_failed = /** @type {(inputs: Worker_Config_Save_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to save policy`)
};

export const worker_config_saved_global = /** @type {(inputs: Worker_Config_Saved_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Global default policy saved`)
};

export const worker_config_saved_local = /** @type {(inputs: Worker_Config_Saved_LocalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Policy saved to .owlgate/policy.yaml`)
};

export const worker_config_saved_remote = /** @type {(inputs: Worker_Config_Saved_RemoteInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Policy saved on ${i?.envName}`)
};

export const worker_config_unset_empty = /** @type {(inputs: Worker_Config_Unset_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`No fields specified to reset to global inheritance.`)
};

export const worker_config_unset_failed = /** @type {(inputs: Worker_Config_Unset_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to reset inheritance`)
};

export const worker_decision_accepted = /** @type {(inputs: Worker_Decision_AcceptedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Accepted ${i?.caseId}`)
};

export const worker_decision_accepted_opt = /** @type {(inputs: Worker_Decision_Accepted_OptInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Accepted ${i?.caseId} (${i?.optionId})`)
};

export const worker_decision_already_accepted = /** @type {(inputs: Worker_Decision_Already_AcceptedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Decision ${i?.caseId} is already accepted; no action needed`)
};

export const worker_decision_already_rolled_back = /** @type {(inputs: Worker_Decision_Already_Rolled_BackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Decision ${i?.caseId} already rolled back; skipped duplicate action`)
};

export const worker_decision_manual_fallback = /** @type {(inputs: Worker_Decision_Manual_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Manual compensation required`)
};

export const worker_decision_manual_next = /** @type {(inputs: Worker_Decision_Manual_NextInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`; then run ${i?.cmd}`)
};

export const worker_decision_manual_rollback = /** @type {(inputs: Worker_Decision_Manual_RollbackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Manual rollback required${i?.reason}: ${i?.summary}${i?.next}`)
};

export const worker_decision_manual_summary_cmd = /** @type {(inputs: Worker_Decision_Manual_Summary_CmdInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.summary}; command: ${i?.command}`)
};

export const worker_decision_missing_id = /** @type {(inputs: Worker_Decision_Missing_IdInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Missing decision caseId.`)
};

export const worker_decision_reason_base_sha_mismatch = /** @type {(inputs: Worker_Decision_Reason_Base_Sha_MismatchInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Recorded base_sha (${i?.recorded}) does not match pre-decision baseline (${i?.baseline})`)
};

export const worker_decision_reason_branch_mismatch = /** @type {(inputs: Worker_Decision_Reason_Branch_MismatchInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Current branch (${i?.current}) does not match decision branch (${i?.expected})`)
};

export const worker_decision_reason_missing_trailer = /** @type {(inputs: Worker_Decision_Reason_Missing_TrailerInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`None of the ${i?.count} commit(s) in ${i?.baseSha7}..HEAD contain the attribution trailer (OwlGate-Decision: ${i?.caseId}); refusing to blindly revert the range`)
};

export const worker_decision_reason_no_direct_shell = /** @type {(inputs: Worker_Decision_Reason_No_Direct_ShellInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Model-generated commands or manual steps are never executed directly in a shell`)
};

export const worker_decision_reason_repo_mismatch = /** @type {(inputs: Worker_Decision_Reason_Repo_MismatchInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Current repository (${i?.current}) does not match decision repository (${i?.expected})`)
};

export const worker_decision_reason_revert_conflict = /** @type {(inputs: Worker_Decision_Reason_Revert_ConflictInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Automatic revert of attributed commit(s) (${i?.commits}) hit a conflict and was aborted: ${i?.detail}`)
};

export const worker_decision_reason_worktree_unverified = /** @type {(inputs: Worker_Decision_Reason_Worktree_UnverifiedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Unable to verify repository ownership for worktree ${i?.worktree}`)
};

export const worker_decision_rolled_back = /** @type {(inputs: Worker_Decision_Rolled_BackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Rolled back ${i?.caseId}`)
};

export const worker_decision_rolled_back_commits = /** @type {(inputs: Worker_Decision_Rolled_Back_CommitsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Rolled back ${i?.caseId} (reverted commit(s): ${i?.commits})`)
};

export const worker_decision_updated = /** @type {(inputs: Worker_Decision_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Decision review updated`)
};

export const worker_guidance_install_agent = /** @type {(inputs: Worker_Guidance_Install_AgentInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Installed auto-guidance hook for ${i?.agent}`)
};

export const worker_guidance_install_all = /** @type {(inputs: Worker_Guidance_Install_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Installed auto-guidance hooks`)
};

export const worker_guidance_invalid_action = /** @type {(inputs: Worker_Guidance_Invalid_ActionInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Invalid guidance action`)
};

export const worker_guidance_read_failed = /** @type {(inputs: Worker_Guidance_Read_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to read local guidance status`)
};

export const worker_guidance_remote_failed = /** @type {(inputs: Worker_Guidance_Remote_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to update remote guidance`)
};

export const worker_guidance_uninstall_agent = /** @type {(inputs: Worker_Guidance_Uninstall_AgentInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Removed auto-guidance hook for ${i?.agent}`)
};

export const worker_guidance_uninstall_all = /** @type {(inputs: Worker_Guidance_Uninstall_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Removed auto-guidance hooks`)
};

export const worker_host_unreachable = /** @type {(inputs: Worker_Host_UnreachableInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Cannot reach host ${i?.envName}`)
};

export const worker_lease_no_slug = /** @type {(inputs: Worker_Lease_No_SlugInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Source repo lacks verifiable owner/repo identity; skipped remote sync`)
};

export const worker_lease_remote_ambiguous = /** @type {(inputs: Worker_Lease_Remote_AmbiguousInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Remote host ${i?.label} has multiple repos matching ${i?.slug}; skipped`)
};

export const worker_lease_remote_failed = /** @type {(inputs: Worker_Lease_Remote_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to grant remote delegation lease`)
};

export const worker_lease_remote_missing_repo = /** @type {(inputs: Worker_Lease_Remote_Missing_RepoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Remote host ${i?.label} has no verified repo matching ${i?.slug}; skipped`)
};

export const worker_lease_remote_unsupported = /** @type {(inputs: Worker_Lease_Remote_UnsupportedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Remote host ${i?.label} CLI${i?.version} does not support timed delegation leases; skipped. Upgrade CLI first.`)
};

export const worker_open_file_failed = /** @type {(inputs: Worker_Open_File_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to open file: ${i?.detail}`)
};

export const worker_open_file_invalid_path = /** @type {(inputs: Worker_Open_File_Invalid_PathInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Invalid file path or outside worktree`)
};

export const worker_open_file_no_ws = /** @type {(inputs: Worker_Open_File_No_WsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Matching Orca workspace not found; open it in the left sidebar first`)
};

export const worker_open_file_unsupported = /** @type {(inputs: Worker_Open_File_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`This Orca host does not support opening files in editor`)
};

export const worker_pause_off = /** @type {(inputs: Worker_Pause_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Resumed Reviewer & Oracle dispatch`)
};

export const worker_pause_on = /** @type {(inputs: Worker_Pause_OnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Paused new Reviewer & Oracle dispatch`)
};

export const worker_quotas_read_failed = /** @type {(inputs: Worker_Quotas_Read_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Failed to read local quotas`)
};

export const worker_remote_cli_install_failed = /** @type {(inputs: Worker_Remote_Cli_Install_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Install failed on ${i?.envName}: ${i?.detail}`)
};

export const worker_remote_cli_install_timeout = /** @type {(inputs: Worker_Remote_Cli_Install_TimeoutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Install timed out on ${i?.envName}; check paired host connectivity and Node >= 24.`)
};

export const worker_remote_cli_installer_timeout = /** @type {(inputs: Worker_Remote_Cli_Installer_TimeoutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Installer startup timed out on ${i?.envName}; verify Node >= 24 on paired host.`)
};

export const worker_remote_cli_no_handle = /** @type {(inputs: Worker_Remote_Cli_No_HandleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Host ${i?.envName} did not return a terminal handle.`)
};

export const worker_remote_cli_no_workspace = /** @type {(inputs: Worker_Remote_Cli_No_WorkspaceInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`No usable workspace found on ${i?.envName}.`)
};

export const worker_remote_cli_open_term_failed = /** @type {(inputs: Worker_Remote_Cli_Open_Term_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Unable to open terminal on ${i?.envName}: ${i?.detail}`)
};

export const worker_remote_cli_synced = /** @type {(inputs: Worker_Remote_Cli_SyncedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} CLI synced to bundled v${i?.version}.`)
};

export const worker_remote_cli_synced_preserved = /** @type {(inputs: Worker_Remote_Cli_Synced_PreservedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} CLI synced to bundled v${i?.version} (existing non-plugin shim preserved).`)
};

export const worker_remote_cli_transfer_failed = /** @type {(inputs: Worker_Remote_Cli_Transfer_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to transfer install package to ${i?.envName} (chunk ${i?.chunk}/${i?.total}): ${i?.detail}`)
};

export const worker_remote_cli_transfer_timeout = /** @type {(inputs: Worker_Remote_Cli_Transfer_TimeoutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Package transfer timed out on ${i?.envName} (chunk ${i?.chunk}/${i?.total}); check paired host connectivity.`)
};

export const worker_remote_guidance_outdated = /** @type {(inputs: Worker_Remote_Guidance_OutdatedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Remote ${i?.envName} CLI is outdated; upgrade CLI below to use Agent Auto-Guidance.`)
};

export const worker_remote_jump_fallback = /** @type {(inputs: Worker_Remote_Jump_FallbackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`No active terminal found on remote host ${i?.envName}; click to open the remote project from the Orca sidebar.`)
};

export const worker_remote_jump_fallback_err = /** @type {(inputs: Worker_Remote_Jump_Fallback_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Unable to focus session on remote host ${i?.envName} (${i?.detail}); open the remote project from the Orca sidebar.`)
};

export const worker_remote_jump_focused = /** @type {(inputs: Worker_Remote_Jump_FocusedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Switched to matching workspace on ${i?.envName}.`)
};

export const worker_remote_jump_focused_resume_err = /** @type {(inputs: Worker_Remote_Jump_Focused_Resume_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Switched to matching workspace on ${i?.envName} (could not resume session directly: ${i?.detail}).`)
};

export const worker_remote_jump_running_focused = /** @type {(inputs: Worker_Remote_Jump_Running_FocusedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Session running; switched to matching workspace on ${i?.envName}.`)
};

export const worker_script_missing = /** @type {(inputs: Worker_Script_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Custom script path is not configured.`)
};

export const worker_session_missing = /** @type {(inputs: Worker_Session_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Session is no longer in Orca history`)
};

export const worker_session_open_err = /** @type {(inputs: Worker_Session_Open_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to focus running terminal: ${i?.detail}`)
};

export const worker_session_remote_err = /** @type {(inputs: Worker_Session_Remote_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to open remote workspace: ${i?.detail}`)
};

export const worker_session_remote_focused = /** @type {(inputs: Worker_Session_Remote_FocusedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Switched to remote workspace`)
};

export const worker_session_remote_focused_resume_err = /** @type {(inputs: Worker_Session_Remote_Focused_Resume_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Switched to remote workspace (could not resume session: ${i?.detail})`)
};

export const worker_session_remote_missing = /** @type {(inputs: Worker_Session_Remote_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Matching remote workspace not found; open the project in Orca first`)
};

export const worker_session_resume_err = /** @type {(inputs: Worker_Session_Resume_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to resume session: ${i?.detail}`)
};

export const worker_session_running_focused = /** @type {(inputs: Worker_Session_Running_FocusedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Session running; switched to its workspace`)
};

export const worker_session_running_unreachable = /** @type {(inputs: Worker_Session_Running_UnreachableInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Session running, but no focusable terminal or workspace found`)
};

export const worker_session_ws_err = /** @type {(inputs: Worker_Session_Ws_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Failed to open running workspace: ${i?.detail}`)
};

export const worker_target_conflict = /** @type {(inputs: Worker_Target_ConflictInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Policy target file changed; reloaded effective policy`)
};