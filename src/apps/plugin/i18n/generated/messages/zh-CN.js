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
	return /** @type {LocalizedString} */ (`取消`)
};

export const common_close = /** @type {(inputs: Common_CloseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`关闭`)
};

export const common_collapse = /** @type {(inputs: Common_CollapseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`收起`)
};

export const common_copy = /** @type {(inputs: Common_CopyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制`)
};

export const common_current = /** @type {(inputs: Common_CurrentInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前`)
};

export const common_default = /** @type {(inputs: Common_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`默认`)
};

export const common_export = /** @type {(inputs: Common_ExportInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`导出`)
};

export const common_install = /** @type {(inputs: Common_InstallInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`安装`)
};

export const common_installing = /** @type {(inputs: Common_InstallingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`安装中…`)
};

export const common_local = /** @type {(inputs: Common_LocalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本地`)
};

export const common_local_cli = /** @type {(inputs: Common_Local_CliInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本机 CLI`)
};

export const common_none = /** @type {(inputs: Common_NoneInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无`)
};

export const common_off = /** @type {(inputs: Common_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已关闭`)
};

export const common_offline = /** @type {(inputs: Common_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`离线`)
};

export const common_on = /** @type {(inputs: Common_OnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已开启`)
};

export const common_operation_failed = /** @type {(inputs: Common_Operation_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`操作失败`)
};

export const common_paired_env = /** @type {(inputs: Common_Paired_EnvInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`配对环境 ${i?.envName}`)
};

export const common_refresh = /** @type {(inputs: Common_RefreshInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`刷新`)
};

export const common_remove = /** @type {(inputs: Common_RemoveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`移除`)
};

export const common_repair = /** @type {(inputs: Common_RepairInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`补齐`)
};

export const common_retry = /** @type {(inputs: Common_RetryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`重试`)
};

export const common_save = /** @type {(inputs: Common_SaveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`保存`)
};

export const common_settings = /** @type {(inputs: Common_SettingsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`设置`)
};

export const common_submitting = /** @type {(inputs: Common_SubmittingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`提交中…`)
};

export const common_syncing = /** @type {(inputs: Common_SyncingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`同步中…`)
};

export const common_test = /** @type {(inputs: Common_TestInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`测试`)
};

export const common_testing = /** @type {(inputs: Common_TestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`测试中…`)
};

export const common_undo = /** @type {(inputs: Common_UndoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`撤销`)
};

export const common_unknown_time = /** @type {(inputs: Common_Unknown_TimeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未知时间`)
};

export const common_unsaved = /** @type {(inputs: Common_UnsavedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未保存`)
};

export const common_upgrade = /** @type {(inputs: Common_UpgradeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`升级`)
};

export const common_upgrading = /** @type {(inputs: Common_UpgradingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`升级中…`)
};

export const delegation_accept = /** @type {(inputs: Delegation_AcceptInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`确认采纳`)
};

export const delegation_accepted = /** @type {(inputs: Delegation_AcceptedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已确认采纳`)
};

export const delegation_allow_repo = /** @type {(inputs: Delegation_Allow_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`允许本仓库托管`)
};

export const delegation_comp_command_fallback = /** @type {(inputs: Delegation_Comp_Command_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`需手动执行补偿命令`)
};

export const delegation_comp_command_label = /** @type {(inputs: Delegation_Comp_Command_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`建议补偿命令（需手动执行）`)
};

export const delegation_comp_git_revert_detail = /** @type {(inputs: Delegation_Comp_Git_Revert_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`基准 ${i?.sha} · 仅回滚本决策提交`)
};

export const delegation_comp_git_revert_label = /** @type {(inputs: Delegation_Comp_Git_Revert_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`按提交归属回滚`)
};

export const delegation_comp_manual_fallback = /** @type {(inputs: Delegation_Comp_Manual_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`需人工审阅并回滚`)
};

export const delegation_comp_manual_label = /** @type {(inputs: Delegation_Comp_Manual_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`人工处理`)
};

export const delegation_copied_demo = /** @type {(inputs: Delegation_Copied_DemoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已复制 ${i?.fileName}`)
};

export const delegation_copy_code = /** @type {(inputs: Delegation_Copy_CodeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制代码`)
};

export const delegation_custom_script_label = /** @type {(inputs: Delegation_Custom_Script_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义脚本（可选，覆盖默认时段）`)
};

export const delegation_custom_script_path_aria = /** @type {(inputs: Delegation_Custom_Script_Path_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义脚本路径`)
};

export const delegation_custom_tz_label = /** @type {(inputs: Delegation_Custom_Tz_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义 IANA 时区`)
};

export const delegation_custom_tz_option = /** @type {(inputs: Delegation_Custom_Tz_OptionInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`其他 IANA 时区…`)
};

export const delegation_custom_tz_placeholder = /** @type {(inputs: Delegation_Custom_Tz_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`如 Europe/Amsterdam`)
};

export const delegation_demo_hide = /** @type {(inputs: Delegation_Demo_HideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`收起示例`)
};

export const delegation_demo_hint_save = /** @type {(inputs: Delegation_Demo_Hint_SaveInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`建议保存到 ${i?.path} 后点「填入路径」再点「测试」；若保存到其他目录，请改为实际路径。`)
};

export const delegation_demo_holiday_label = /** @type {(inputs: Delegation_Demo_Holiday_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`中国节假日`)
};

export const delegation_demo_holiday_summary = /** @type {(inputs: Delegation_Demo_Holiday_SummaryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`法定节假日与周末托管，调休补班与工作日按默认时段`)
};

export const delegation_demo_protocol = /** @type {(inputs: Delegation_Demo_ProtocolInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.summary}。支持 .mjs / .js / .py / .ps1 或可执行脚本，2 秒内向 stdout 输出 resting / online / default 或单行 JSON（可读 OWLGATE_TIMEZONE、OWLGATE_NOW_ISO）。`)
};

export const delegation_demo_save_failed_copied = /** @type {(inputs: Delegation_Demo_Save_Failed_CopiedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`保存失败，已复制 ${i?.fileName} 到剪贴板`)
};

export const delegation_demo_saved = /** @type {(inputs: Delegation_Demo_SavedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已保存 ${i?.fileName}；若保存到 ~/.config/owlgate/probes/，可点「填入路径」再点「测试」`)
};

export const delegation_demo_show = /** @type {(inputs: Delegation_Demo_ShowInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`查看示例`)
};

export const delegation_demo_weekend_label = /** @type {(inputs: Delegation_Demo_Weekend_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`极简示例`)
};

export const delegation_demo_weekend_summary = /** @type {(inputs: Delegation_Demo_Weekend_SummaryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`周末全天托管，工作日按默认托管时段`)
};

export const delegation_drawer_close = /** @type {(inputs: Delegation_Drawer_CloseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`关闭托管抽屉`)
};

export const delegation_drawer_hint = /** @type {(inputs: Delegation_Drawer_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`到期自动切回在线，L2 红线永不代决`)
};

export const delegation_drawer_title = /** @type {(inputs: Delegation_Drawer_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`签发托管租约`)
};

export const delegation_err_invalid_tz = /** @type {(inputs: Delegation_Err_Invalid_TzInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`时区无效：${i?.tz}（请使用 IANA 时区，如 Asia/Shanghai）`)
};

export const delegation_err_window_format = /** @type {(inputs: Delegation_Err_Window_FormatInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`默认托管时段格式必须为 HH:MM-HH:MM（如 23:00-08:30）`)
};

export const delegation_err_window_range = /** @type {(inputs: Delegation_Err_Window_RangeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`默认托管时段的小时范围是 00-23，分钟范围是 00-59`)
};

export const delegation_err_window_same = /** @type {(inputs: Delegation_Err_Window_SameInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`默认托管时段的起止时间不能相同`)
};

export const delegation_fill_path = /** @type {(inputs: Delegation_Fill_PathInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`填入路径`)
};

export const delegation_footer_btn = /** @type {(inputs: Delegation_Footer_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`托管`)
};

export const delegation_footer_btn_tip = /** @type {(inputs: Delegation_Footer_Btn_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`签发带过期时间的托管租约`)
};

export const delegation_footer_go_online = /** @type {(inputs: Delegation_Footer_Go_OnlineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`切回在线`)
};

export const delegation_footer_go_online_tip = /** @type {(inputs: Delegation_Footer_Go_Online_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`托管中，点击切回在线`)
};

export const delegation_footer_revoke = /** @type {(inputs: Delegation_Footer_RevokeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`撤销租约`)
};

export const delegation_footer_revoke_tip = /** @type {(inputs: Delegation_Footer_Revoke_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`托管租约生效中，点击撤销并切回在线`)
};

export const delegation_footer_revoking = /** @type {(inputs: Delegation_Footer_RevokingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`撤销中…`)
};

export const delegation_grant_btn = /** @type {(inputs: Delegation_Grant_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`签发租约`)
};

export const delegation_grant_failed = /** @type {(inputs: Delegation_Grant_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`签发托管租约失败`)
};

export const delegation_granted = /** @type {(inputs: Delegation_GrantedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已签发托管租约`)
};

export const delegation_granted_partial_title = /** @type {(inputs: Delegation_Granted_Partial_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已签发租约，${i?.count} 台远端主机已跳过`)
};

export const delegation_granted_with_skips = /** @type {(inputs: Delegation_Granted_With_SkipsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已签发托管租约（${i?.count} 台远端主机已跳过：${i?.hosts}）`)
};

export const delegation_granting = /** @type {(inputs: Delegation_GrantingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`签发中…`)
};

export const delegation_pending_count = /** @type {(inputs: Delegation_Pending_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 项`)
};

export const delegation_pending_title = /** @type {(inputs: Delegation_Pending_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`待审阅托管决策`)
};

export const delegation_quiet_window_label = /** @type {(inputs: Delegation_Quiet_Window_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`默认托管时段`)
};

export const delegation_reason_disabled_in_repo = /** @type {(inputs: Delegation_Reason_Disabled_In_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前仓库已关闭托管（delegation.enabled = false）。`)
};

export const delegation_reason_lease_active = /** @type {(inputs: Delegation_Reason_Lease_ActiveInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`命中生效中的托管租约 ${i?.leaseId}（剩余额度 ${i?.remaining}/${i?.max}）。`)
};

export const delegation_reason_lease_budget_exhausted = /** @type {(inputs: Delegation_Reason_Lease_Budget_ExhaustedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`托管租约 ${i?.leaseId} 决策额度已用尽（${i?.used}/${i?.max}）。`)
};

export const delegation_reason_online_default = /** @type {(inputs: Delegation_Reason_Online_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前在线；L1 决策需人工确认。`)
};

export const delegation_reason_paused = /** @type {(inputs: Delegation_Reason_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate 派发已暂停。`)
};

export const delegation_reason_pep_blocked = /** @type {(inputs: Delegation_Reason_Pep_BlockedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`PEP 拒绝自动代决。`)
};

export const delegation_reason_pep_invalid_path = /** @type {(inputs: Delegation_Reason_Pep_Invalid_PathInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`路径校验未通过：${i?.detail}`)
};

export const delegation_reason_pep_l2_risk = /** @type {(inputs: Delegation_Reason_Pep_L2_RiskInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`命中 L2 红线（${i?.rules}），转人工处理。`)
};

export const delegation_reason_pep_outside_allowed_paths = /** @type {(inputs: Delegation_Reason_Pep_Outside_Allowed_PathsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`改动路径超出 delegation.allowed_paths 范围：${i?.paths}`)
};

export const delegation_reason_quiet_window = /** @type {(inputs: Delegation_Reason_Quiet_WindowInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`处于默认托管时段内（${i?.start}-${i?.end} ${i?.timezone}）。`)
};

export const delegation_reason_script_online = /** @type {(inputs: Delegation_Reason_Script_OnlineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义脚本返回在线模式。`)
};

export const delegation_reason_script_online_detail = /** @type {(inputs: Delegation_Reason_Script_Online_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`自定义脚本返回在线模式：${i?.detail}`)
};

export const delegation_reason_script_resting = /** @type {(inputs: Delegation_Reason_Script_RestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义脚本返回托管模式。`)
};

export const delegation_reason_script_resting_detail = /** @type {(inputs: Delegation_Reason_Script_Resting_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`自定义脚本返回托管模式：${i?.detail}`)
};

export const delegation_repo_hint = /** @type {(inputs: Delegation_Repo_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`时段与脚本继承全局设置；关闭后本仓库所有决策转人工。L2 红线（policy/l2-rules.yaml）永不代决。`)
};

export const delegation_review_accept_ok = /** @type {(inputs: Delegation_Review_Accept_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已确认采纳该决策`)
};

export const delegation_review_failed = /** @type {(inputs: Delegation_Review_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`提交决策反馈失败`)
};

export const delegation_review_rollback_ok = /** @type {(inputs: Delegation_Review_Rollback_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已推翻并回滚该决策`)
};

export const delegation_revoke_failed = /** @type {(inputs: Delegation_Revoke_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`撤销托管租约失败`)
};

export const delegation_revoked = /** @type {(inputs: Delegation_RevokedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已撤销托管租约，切回在线模式`)
};

export const delegation_rollback = /** @type {(inputs: Delegation_RollbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`推翻并回滚`)
};

export const delegation_rolled_back = /** @type {(inputs: Delegation_Rolled_BackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已推翻并回滚`)
};

export const delegation_save_file = /** @type {(inputs: Delegation_Save_FileInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`保存文件`)
};

export const delegation_scope_global = /** @type {(inputs: Delegation_Scope_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前主机全部仓库`)
};

export const delegation_scope_repo = /** @type {(inputs: Delegation_Scope_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仅当前仓库`)
};

export const delegation_script_err = /** @type {(inputs: Delegation_Script_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`脚本异常 · ${i?.detail}`)
};

export const delegation_script_err_fallback = /** @type {(inputs: Delegation_Script_Err_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已回退默认时段`)
};

export const delegation_script_ok = /** @type {(inputs: Delegation_Script_OkInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`脚本正常 · ${i?.state}`)
};

export const delegation_script_ok_reason = /** @type {(inputs: Delegation_Script_Ok_ReasonInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`脚本正常 · ${i?.state}（${i?.reason}）`)
};

export const delegation_script_state_default = /** @type {(inputs: Delegation_Script_State_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`回退默认时段`)
};

export const delegation_script_state_online = /** @type {(inputs: Delegation_Script_State_OnlineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前在线`)
};

export const delegation_script_state_resting = /** @type {(inputs: Delegation_Script_State_RestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前托管`)
};

export const delegation_script_test_failed = /** @type {(inputs: Delegation_Script_Test_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`脚本检测失败`)
};

export const delegation_script_testing = /** @type {(inputs: Delegation_Script_TestingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`正在测试脚本…`)
};

export const delegation_script_unconfigured = /** @type {(inputs: Delegation_Script_UnconfiguredInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未配置时按默认时段判断`)
};

export const delegation_script_untested = /** @type {(inputs: Delegation_Script_UntestedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`尚未测试 · 返回 online / resting / default`)
};

export const delegation_section_title = /** @type {(inputs: Delegation_Section_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`托管`)
};

export const delegation_summary_custom_script = /** @type {(inputs: Delegation_Summary_Custom_ScriptInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义脚本`)
};

export const delegation_summary_no_window = /** @type {(inputs: Delegation_Summary_No_WindowInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未设默认时段`)
};

export const delegation_summary_repo_allowed_inherit = /** @type {(inputs: Delegation_Summary_Repo_Allowed_InheritInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已允许 · 继承全局`)
};

export const delegation_summary_repo_allowed_window = /** @type {(inputs: Delegation_Summary_Repo_Allowed_WindowInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已允许 · ${i?.window}`)
};

export const delegation_summary_repo_disabled = /** @type {(inputs: Delegation_Summary_Repo_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本仓库已关闭`)
};

export const delegation_summary_temp_lease = /** @type {(inputs: Delegation_Summary_Temp_LeaseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`临时租约生效中`)
};

export const delegation_sync_remote = /** @type {(inputs: Delegation_Sync_RemoteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`同时下发到已连接远端主机`)
};

export const delegation_ttl_2h = /** @type {(inputs: Delegation_Ttl_2hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`2 小时`)
};

export const delegation_ttl_4h = /** @type {(inputs: Delegation_Ttl_4hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`4 小时`)
};

export const delegation_ttl_8h = /** @type {(inputs: Delegation_Ttl_8hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`8 小时`)
};

export const delegation_ttl_until_0900 = /** @type {(inputs: Delegation_Ttl_Until_0900Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`至 09:00`)
};

export const delegation_tz_current = /** @type {(inputs: Delegation_Tz_CurrentInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.label}（当前）`)
};

export const delegation_tz_label = /** @type {(inputs: Delegation_Tz_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`时区`)
};

export const delegation_tz_local = /** @type {(inputs: Delegation_Tz_LocalInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.label}（本机）`)
};

export const footer_pause_dispatch = /** @type {(inputs: Footer_Pause_DispatchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`暂停派发`)
};

export const footer_resume_dispatch = /** @type {(inputs: Footer_Resume_DispatchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`恢复派发`)
};

export const gate_notify_carry_forward_body = /** @type {(inputs: Gate_Notify_Carry_Forward_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate：当前分支源码补丁与已通过审查 ${i?.caseId}（${i?.sha7}）一致，已放行。若远端启用了必需检查，推送后可运行 \`owlgate review\` 立即同步 owlgate/review 状态。`)
};

export const gate_notify_carry_forward_title = /** @type {(inputs: Gate_Notify_Carry_Forward_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate：沿用 ${i?.sha7} 的审查通过记录`)
};

export const gate_notify_delegation_conflict_blocking_title = /** @type {(inputs: Gate_Notify_Delegation_Conflict_Blocking_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：仓库托管覆盖与全局策略冲突（仍拦截）`)
};

export const gate_notify_delegation_conflict_enforcing_title = /** @type {(inputs: Gate_Notify_Delegation_Conflict_Enforcing_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：仓库托管覆盖与全局策略冲突（按全局边界执行）`)
};

export const gate_notify_global_relaxed_body = /** @type {(inputs: Gate_Notify_Global_Relaxed_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`全局策略 ${i?.path} 包含放宽项：${i?.detail}`)
};

export const gate_notify_global_relaxed_title = /** @type {(inputs: Gate_Notify_Global_Relaxed_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：全局策略放宽了默认门禁`)
};

export const gate_notify_invalid_global_title = /** @type {(inputs: Gate_Notify_Invalid_Global_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：全局策略无效（已忽略全局层，门禁仍生效）`)
};

export const gate_notify_invalid_layer_body = /** @type {(inputs: Gate_Notify_Invalid_Layer_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.error}。请修复 ${i?.path} 后运行 \`owlgate config show\` 验证。`)
};

export const gate_notify_invalid_policy_allow_body = /** @type {(inputs: Gate_Notify_Invalid_Policy_Allow_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.error}。请修复后运行 \`owlgate policy test\` 验证。`)
};

export const gate_notify_invalid_policy_allow_title = /** @type {(inputs: Gate_Notify_Invalid_Policy_Allow_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：策略配置无效（已放行）`)
};

export const gate_notify_invalid_primary_title = /** @type {(inputs: Gate_Notify_Invalid_Primary_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：主仓库策略无效（已忽略主仓库层，门禁仍生效）`)
};

export const gate_notify_multi_layer_title = /** @type {(inputs: Gate_Notify_Multi_Layer_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：策略告警（多层）`)
};

export const gate_notify_primary_relaxed_body = /** @type {(inputs: Gate_Notify_Primary_Relaxed_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`继承的主仓库策略 ${i?.path} 包含放宽项：${i?.detail}`)
};

export const gate_notify_primary_relaxed_title = /** @type {(inputs: Gate_Notify_Primary_Relaxed_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：主仓库策略放宽了默认门禁`)
};

export const gate_notify_retired_enforce_body = /** @type {(inputs: Gate_Notify_Retired_Enforce_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate：策略文件 ${i?.path} 使用了已废弃键 \`enforce\`（已拦截）。请删除该行后重新审查（或使用 \`owlgate review --skip --reason "<reason>"\` 单次跳过）。`)
};

export const gate_notify_retired_key_title = /** @type {(inputs: Gate_Notify_Retired_Key_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`owlgate：策略包含已废弃键（已拦截）`)
};

export const gate_notify_retired_reviewer_family_body = /** @type {(inputs: Gate_Notify_Retired_Reviewer_Family_BodyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`owlgate：策略文件 ${i?.path} 使用了已废弃键 \`review.reviewer_family\`（已拦截）。请迁移到 \`cross_family.reviewer\` 后重新审查。`)
};

export const gate_policy_err_default_missing = /** @type {(inputs: Gate_Policy_Err_Default_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未找到内置默认策略（预期路径：policy/default.yaml）。`)
};

export const gate_policy_err_delegation_conflict = /** @type {(inputs: Gate_Policy_Err_Delegation_ConflictInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`仓库策略 ${i?.path} 不得放宽全局托管边界：${i?.detail}`)
};

export const gate_policy_err_forbidden_repo_keys = /** @type {(inputs: Gate_Policy_Err_Forbidden_Repo_KeysInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`仓库策略 ${i?.path} 无效：个人托管键（${i?.keys}）仅可在全局策略中配置。`)
};

export const gate_policy_err_invalid_config = /** @type {(inputs: Gate_Policy_Err_Invalid_ConfigInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`策略配置 ${i?.path} 无效：${i?.detail}`)
};

export const gate_policy_err_invalid_timezone = /** @type {(inputs: Gate_Policy_Err_Invalid_TimezoneInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`策略配置 ${i?.path} 无效：无效的 IANA 时区 "${i?.timezone}"。`)
};

export const gate_policy_err_io = /** @type {(inputs: Gate_Policy_Err_IoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法读取策略文件 ${i?.path}：${i?.detail}`)
};

export const gate_policy_err_l2_human_removed = /** @type {(inputs: Gate_Policy_Err_L2_Human_RemovedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`全局策略 ${i?.path} 不得移除 L2 人工审批规则（INV-18）。`)
};

export const gate_policy_err_merged_config = /** @type {(inputs: Gate_Policy_Err_Merged_ConfigInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`合并后的策略配置 ${i?.path} 无效：${i?.detail}`)
};

export const gate_policy_err_merged_global = /** @type {(inputs: Gate_Policy_Err_Merged_GlobalInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`合并全局策略 ${i?.path} 后的配置无效：${i?.detail}`)
};

export const gate_policy_err_yaml = /** @type {(inputs: Gate_Policy_Err_YamlInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`策略文件 ${i?.path} 的 YAML 语法无效：${i?.detail}`)
};

export const gate_relax_cross_family = /** @type {(inputs: Gate_Relax_Cross_FamilyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`门禁放宽：cross_family.${i?.role} 约束弱化（${i?.prev} -> ${i?.next}）`)
};

export const gate_relax_delegation_enabled = /** @type {(inputs: Gate_Relax_Delegation_EnabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`门禁放宽：在全局禁用基线上重新开启了 delegation.enabled`)
};

export const gate_relax_delegation_paths_broadened = /** @type {(inputs: Gate_Relax_Delegation_Paths_BroadenedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`门禁放宽：delegation.allowed_paths 范围超出了基线限制`)
};

export const gate_relax_delegation_paths_removed = /** @type {(inputs: Gate_Relax_Delegation_Paths_RemovedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`门禁放宽：移除或清空了 delegation.allowed_paths`)
};

export const gate_relax_l2_human = /** @type {(inputs: Gate_Relax_L2_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`门禁放宽：L2 人工审批规则被移除或弱化`)
};

export const gate_relax_l2_rules = /** @type {(inputs: Gate_Relax_L2_RulesInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`门禁放宽：L2 风险规则被移除或弱化`)
};

export const gate_relax_skip_rule = /** @type {(inputs: Gate_Relax_Skip_RuleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`门禁放宽：新增或扩大了 skip 跳过规则`)
};

export const guidance_action_hint_disabled = /** @type {(inputs: Guidance_Action_Hint_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`如需启用，请在 Codex 中运行 /hooks 启用 OwlGate 钩子`)
};

export const guidance_action_hint_install = /** @type {(inputs: Guidance_Action_Hint_InstallInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`运行 owlgate guidance install --agent ${i?.id}`)
};

export const guidance_action_hint_needs_trust = /** @type {(inputs: Guidance_Action_Hint_Needs_TrustInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`请在 Codex 中运行 /hooks 确认信任 OwlGate 钩子`)
};

export const guidance_action_hint_partial = /** @type {(inputs: Guidance_Action_Hint_PartialInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`点击「补齐」或运行 owlgate guidance install --agent ${i?.id}`)
};

export const guidance_action_hint_paused = /** @type {(inputs: Guidance_Action_Hint_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`打开「启用自动提醒」开关或运行 owlgate guidance on`)
};

export const guidance_badge_active_ratio = /** @type {(inputs: Guidance_Badge_Active_RatioInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.active}/${i?.supported} 已生效`)
};

export const guidance_badge_loading = /** @type {(inputs: Guidance_Badge_LoadingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取中…`)
};

export const guidance_badge_not_installed = /** @type {(inputs: Guidance_Badge_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未安装`)
};

export const guidance_badge_off = /** @type {(inputs: Guidance_Badge_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已关闭`)
};

export const guidance_badge_unavailable = /** @type {(inputs: Guidance_Badge_UnavailableInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`不可用`)
};

export const guidance_card_desc = /** @type {(inputs: Guidance_Card_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`会话开始时提醒先审方案再审查，不拦截操作`)
};

export const guidance_card_title = /** @type {(inputs: Guidance_Card_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Agent 自动提醒`)
};

export const guidance_enable_switch = /** @type {(inputs: Guidance_Enable_SwitchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`启用自动提醒`)
};

export const guidance_install_all = /** @type {(inputs: Guidance_Install_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`一键安装`)
};

export const guidance_load_failed = /** @type {(inputs: Guidance_Load_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取 Agent 自动提醒状态失败`)
};

export const guidance_loading_skeleton = /** @type {(inputs: Guidance_Loading_SkeletonInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取 Agent 自动提醒状态`)
};

export const guidance_no_agents = /** @type {(inputs: Guidance_No_AgentsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前主机未检测到已安装 Agent。`)
};

export const guidance_off_ok = /** @type {(inputs: Guidance_Off_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已关闭自动提醒`)
};

export const guidance_on_ok = /** @type {(inputs: Guidance_On_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已开启自动提醒`)
};

export const guidance_reason_active = /** @type {(inputs: Guidance_Reason_ActiveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已生效（会话启动、压缩后与每轮开始按需提醒）`)
};

export const guidance_reason_disabled = /** @type {(inputs: Guidance_Reason_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Codex 中 OwlGate 钩子被显式禁用（enabled = false），未自动启用`)
};

export const guidance_reason_needs_trust = /** @type {(inputs: Guidance_Reason_Needs_TrustInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已写入 Codex 钩子，等待用户首次确认信任`)
};

export const guidance_reason_not_installed = /** @type {(inputs: Guidance_Reason_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`尚未挂载 OwlGate 自动提醒钩子`)
};

export const guidance_reason_partial = /** @type {(inputs: Guidance_Reason_PartialInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已有 ${i?.installed}/${i?.total} 个配置文件挂载钩子，部分配置副本缺失`)
};

export const guidance_reason_paused = /** @type {(inputs: Guidance_Reason_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`钩子已安装，但全局提醒开关已关闭`)
};

export const guidance_reason_unsupported = /** @type {(inputs: Guidance_Reason_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`该 Agent 暂不支持自动提醒（可配合全局 owlgate Skill 与推送防线使用）`)
};

export const guidance_refresh_label = /** @type {(inputs: Guidance_Refresh_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`刷新 Agent 提醒状态`)
};

export const guidance_remove_all = /** @type {(inputs: Guidance_Remove_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全部移除`)
};

export const guidance_removing = /** @type {(inputs: Guidance_RemovingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`移除中…`)
};

export const guidance_state_active = /** @type {(inputs: Guidance_State_ActiveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已安装`)
};

export const guidance_state_disabled_by_user = /** @type {(inputs: Guidance_State_Disabled_By_UserInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已被禁用`)
};

export const guidance_state_needs_trust = /** @type {(inputs: Guidance_State_Needs_TrustInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`待确认信任`)
};

export const guidance_state_not_installed = /** @type {(inputs: Guidance_State_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未安装`)
};

export const guidance_state_partial = /** @type {(inputs: Guidance_State_PartialInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`部分生效`)
};

export const guidance_state_paused_by_switch = /** @type {(inputs: Guidance_State_Paused_By_SwitchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已关闭`)
};

export const guidance_state_unsupported = /** @type {(inputs: Guidance_State_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`暂不支持`)
};

export const guidance_update_failed = /** @type {(inputs: Guidance_Update_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`更新 Agent 自动提醒失败`)
};

export const guidance_updated = /** @type {(inputs: Guidance_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已更新 Agent 自动提醒`)
};

export const header_host_offline = /** @type {(inputs: Header_Host_OfflineInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.label}（离线）`)
};

export const header_host_select_label = /** @type {(inputs: Header_Host_Select_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`服务器主机`)
};

export const header_refresh_tip = /** @type {(inputs: Header_Refresh_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`刷新当前主机状态`)
};

export const header_settings_back_tip = /** @type {(inputs: Header_Settings_Back_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`返回时间线`)
};

export const header_settings_open_tip = /** @type {(inputs: Header_Settings_Open_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`打开设置`)
};

export const header_status_active = /** @type {(inputs: Header_Status_ActiveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`运行中`)
};

export const header_status_connecting = /** @type {(inputs: Header_Status_ConnectingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`连接中`)
};

export const header_status_delegated = /** @type {(inputs: Header_Status_DelegatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`托管中`)
};

export const header_status_delegated_rem = /** @type {(inputs: Header_Status_Delegated_RemInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`托管中 · 剩 ${i?.rem}`)
};

export const header_status_disconnected = /** @type {(inputs: Header_Status_DisconnectedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未连接`)
};

export const header_status_offline = /** @type {(inputs: Header_Status_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已离线`)
};

export const header_status_paused = /** @type {(inputs: Header_Status_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已暂停`)
};

export const lang_auto = /** @type {(inputs: Lang_AutoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`跟随 Orca`)
};

export const lang_en = /** @type {(inputs: Lang_EnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`English`)
};

export const lang_label = /** @type {(inputs: Lang_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`界面语言`)
};

export const lang_zh_cn = /** @type {(inputs: Lang_Zh_CnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`简体中文`)
};

export const notice_badge_disabled = /** @type {(inputs: Notice_Badge_DisabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已关闭工作区状态图标`)
};

export const notice_badge_enabled = /** @type {(inputs: Notice_Badge_EnabledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已开启工作区状态图标`)
};

export const notice_badge_failed = /** @type {(inputs: Notice_Badge_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`更新工作区状态图标失败`)
};

export const notice_badge_style_updated = /** @type {(inputs: Notice_Badge_Style_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已更新工作区状态图标样式`)
};

export const notice_cli_install_btn = /** @type {(inputs: Notice_Cli_Install_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`一键安装 CLI`)
};

export const notice_cli_missing_text = /** @type {(inputs: Notice_Cli_Missing_TextInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`安装后即可在该主机查看记录并保存策略。`)
};

export const notice_cli_missing_title = /** @type {(inputs: Notice_Cli_Missing_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.host} 尚未安装 owlgate CLI`)
};

export const notice_cli_outdated_title = /** @type {(inputs: Notice_Cli_Outdated_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.host} CLI 需要升级`)
};

export const notice_cli_reinstalled = /** @type {(inputs: Notice_Cli_ReinstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI 已重装`)
};

export const notice_cli_updated = /** @type {(inputs: Notice_Cli_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI 已更新`)
};

export const notice_conflict_overwrite = /** @type {(inputs: Notice_Conflict_OverwriteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`用我的修改覆盖`)
};

export const notice_conflict_reloaded = /** @type {(inputs: Notice_Conflict_ReloadedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`文件已被其他地方修改，已重新读取`)
};

export const notice_conflict_up_to_date = /** @type {(inputs: Notice_Conflict_Up_To_DateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`配置已与最新内容一致`)
};

export const notice_copy_failed = /** @type {(inputs: Notice_Copy_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`复制失败：${i?.detail}`)
};

export const notice_copy_no_clipboard = /** @type {(inputs: Notice_Copy_No_ClipboardInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制失败：当前环境无可用剪贴板程序。`)
};

export const notice_host_conn_error_title = /** @type {(inputs: Notice_Host_Conn_Error_TitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`主机 ${i?.host} 连接异常`)
};

export const notice_host_switch_paused = /** @type {(inputs: Notice_Host_Switch_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前设置页有未保存修改，已暂停自动切换主机；请先保存或撤销`)
};

export const notice_jump_failed = /** @type {(inputs: Notice_Jump_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`跳转会话失败`)
};

export const notice_load_failed = /** @type {(inputs: Notice_Load_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`加载 OwlGate 状态失败`)
};

export const notice_models_failed = /** @type {(inputs: Notice_Models_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取模型列表失败`)
};

export const notice_open_file_failed = /** @type {(inputs: Notice_Open_File_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无法打开文件`)
};

export const notice_partial_save_failed = /** @type {(inputs: Notice_Partial_Save_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`部分配置保存失败（${i?.detail}），未保存的改动已保留在草稿中`)
};

export const notice_pause_failed = /** @type {(inputs: Notice_Pause_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`切换暂停状态失败`)
};

export const notice_paused_off = /** @type {(inputs: Notice_Paused_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已恢复派发`)
};

export const notice_paused_on = /** @type {(inputs: Notice_Paused_OnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已暂停派发`)
};

export const notice_policy_error_title = /** @type {(inputs: Notice_Policy_Error_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`策略配置错误`)
};

export const notice_saved = /** @type {(inputs: Notice_SavedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`配置已保存`)
};

export const notice_saved_overwrite = /** @type {(inputs: Notice_Saved_OverwriteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`配置已覆盖保存`)
};

export const notice_stale_lead_never = /** @type {(inputs: Notice_Stale_Lead_NeverInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`自 ${i?.clock} 起超过 1 分钟尚未连接成功`)
};

export const notice_stale_lead_prior = /** @type {(inputs: Notice_Stale_Lead_PriorInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`数据自 ${i?.clock} 起已超过 1 分钟未更新`)
};

export const notice_stale_reconnecting = /** @type {(inputs: Notice_Stale_ReconnectingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.lead}，正在连接 ${i?.host}…`)
};

export const notice_stale_title_never = /** @type {(inputs: Notice_Stale_Title_NeverInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未更新 · 尚未连接成功`)
};

export const notice_stale_title_prior = /** @type {(inputs: Notice_Stale_Title_PriorInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`未更新 · 最后成功 ${i?.clock}`)
};

export const notice_stale_with_err = /** @type {(inputs: Notice_Stale_With_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.lead}：${i?.err}`)
};

export const notice_update_check_done = /** @type {(inputs: Notice_Update_Check_DoneInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`检查完成`)
};

export const notice_update_check_failed = /** @type {(inputs: Notice_Update_Check_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`检查更新失败`)
};

export const policy_action_deep_effort = /** @type {(inputs: Policy_Action_Deep_EffortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`深度审查 · ${i?.effort}`)
};

export const policy_action_fast_effort = /** @type {(inputs: Policy_Action_Fast_EffortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`快速审查 · ${i?.effort}`)
};

export const policy_action_human = /** @type {(inputs: Policy_Action_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`人工确认`)
};

export const policy_action_no_model = /** @type {(inputs: Policy_Action_No_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无可用模型`)
};

export const policy_action_skip = /** @type {(inputs: Policy_Action_SkipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`跳过审查`)
};

export const policy_action_standard = /** @type {(inputs: Policy_Action_StandardInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`标准审查`)
};

export const policy_action_standard_effort = /** @type {(inputs: Policy_Action_Standard_EffortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`标准审查 · ${i?.effort}`)
};

export const policy_cond_and = /** @type {(inputs: Policy_Cond_AndInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`且`)
};

export const policy_cond_custom = /** @type {(inputs: Policy_Cond_CustomInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义条件`)
};

export const policy_cond_default = /** @type {(inputs: Policy_Cond_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`其余代码改动（兜底）`)
};

export const policy_cond_docs_only = /** @type {(inputs: Policy_Cond_Docs_OnlyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仅改动文档或变更记录`)
};

export const policy_cond_event_arbitrate = /** @type {(inputs: Policy_Cond_Event_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`争议仲裁`)
};

export const policy_cond_event_decide = /** @type {(inputs: Policy_Cond_Event_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`代理决策`)
};

export const policy_cond_event_other = /** @type {(inputs: Policy_Cond_Event_OtherInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`触发事件：${i?.event}`)
};

export const policy_cond_event_plan = /** @type {(inputs: Policy_Cond_Event_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案评审`)
};

export const policy_cond_event_review = /** @type {(inputs: Policy_Cond_Event_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`代码审查`)
};

export const policy_cond_key_paths = /** @type {(inputs: Policy_Cond_Key_PathsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`涉及关键路径`)
};

export const policy_cond_lines_eq = /** @type {(inputs: Policy_Cond_Lines_EqInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`等于`)
};

export const policy_cond_lines_gt = /** @type {(inputs: Policy_Cond_Lines_GtInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`超过`)
};

export const policy_cond_lines_gte = /** @type {(inputs: Policy_Cond_Lines_GteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`不少于`)
};

export const policy_cond_lines_lt = /** @type {(inputs: Policy_Cond_Lines_LtInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`少于`)
};

export const policy_cond_lines_lte = /** @type {(inputs: Policy_Cond_Lines_LteInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`不超过`)
};

export const policy_cond_lines_other = /** @type {(inputs: Policy_Cond_Lines_OtherInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`改动行数 ${i?.expr}`)
};

export const policy_cond_lines_spec = /** @type {(inputs: Policy_Cond_Lines_SpecInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`单次改动${i?.op} ${i?.count} 行`)
};

export const policy_cond_model_hint = /** @type {(inputs: Policy_Cond_Model_HintInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`指定模型：${i?.model}`)
};

export const policy_cond_paths_only = /** @type {(inputs: Policy_Cond_Paths_OnlyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仅改动指定路径`)
};

export const policy_cond_risk_l0 = /** @type {(inputs: Policy_Cond_Risk_L0Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`低风险改动（L0）`)
};

export const policy_cond_risk_l1 = /** @type {(inputs: Policy_Cond_Risk_L1Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`中风险改动（L1）`)
};

export const policy_cond_risk_l2 = /** @type {(inputs: Policy_Cond_Risk_L2Inputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`高风险改动（L2 红线）`)
};

export const policy_cond_risk_other = /** @type {(inputs: Policy_Cond_Risk_OtherInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`风险等级 ${i?.risk}`)
};

export const policy_err_max_lt_arb = /** @type {(inputs: Policy_Err_Max_Lt_ArbInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`轮数上限不能小于自动仲裁轮数`)
};

export const policy_err_oracle_model = /** @type {(inputs: Policy_Err_Oracle_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`每个 Oracle 候选都需要选择模型`)
};

export const policy_err_positive_int = /** @type {(inputs: Policy_Err_Positive_IntInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`轮数和 Token 阈值必须是正整数`)
};

export const policy_err_reviewer_model = /** @type {(inputs: Policy_Err_Reviewer_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`每个 Reviewer 候选都需要选择模型`)
};

export const policy_family_any = /** @type {(inputs: Policy_Family_AnyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`不限家族`)
};

export const policy_family_prefer = /** @type {(inputs: Policy_Family_PreferInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`优先跨家族`)
};

export const policy_family_require = /** @type {(inputs: Policy_Family_RequireInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`必须跨家族`)
};

export const policy_kind_alias = /** @type {(inputs: Policy_Kind_AliasInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`跟随最新`)
};

export const policy_kind_group = /** @type {(inputs: Policy_Kind_GroupInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`路由组`)
};

export const quota_degraded_hint = /** @type {(inputs: Quota_Degraded_HintInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.window} ${i?.pct}%，优先跳过`)
};

export const quota_exhausted_hint = /** @type {(inputs: Quota_Exhausted_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`额度已耗尽`)
};

export const quota_line_5h = /** @type {(inputs: Quota_Line_5hInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`5 小时剩 ${i?.pct}%${i?.tag}`)
};

export const quota_line_monthly = /** @type {(inputs: Quota_Line_MonthlyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`月剩 ${i?.pct}%${i?.tag}`)
};

export const quota_line_weekly = /** @type {(inputs: Quota_Line_WeeklyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`周剩 ${i?.pct}%${i?.tag}`)
};

export const quota_no_data = /** @type {(inputs: Quota_No_DataInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`暂无额度数据（默认放行）`)
};

export const quota_opt_below = /** @type {(inputs: Quota_Opt_BelowInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.prefix} < ${i?.pct}%`)
};

export const quota_opt_unlimited = /** @type {(inputs: Quota_Opt_UnlimitedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.prefix} 不限`)
};

export const quota_prefix_5h = /** @type {(inputs: Quota_Prefix_5hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`5 小时`)
};

export const quota_prefix_weekly = /** @type {(inputs: Quota_Prefix_WeeklyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`周`)
};

export const quota_refresh_label = /** @type {(inputs: Quota_Refresh_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`刷新额度`)
};

export const quota_refresh_tip = /** @type {(inputs: Quota_Refresh_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`重新读取各 Agent 剩余额度`)
};

export const quota_section_desc = /** @type {(inputs: Quota_Section_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`任一窗口低于所设阈值时，跳过该 Agent`)
};

export const quota_section_title = /** @type {(inputs: Quota_Section_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`额度保底`)
};

export const quota_select_5h_aria = /** @type {(inputs: Quota_Select_5h_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} 5 小时额度阈值`)
};

export const quota_select_weekly_aria = /** @type {(inputs: Quota_Select_Weekly_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} 周额度阈值`)
};

export const quota_short_5h = /** @type {(inputs: Quota_Short_5hInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`5 小时剩`)
};

export const quota_short_weekly = /** @type {(inputs: Quota_Short_WeeklyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`周剩`)
};

export const quota_skeleton_label = /** @type {(inputs: Quota_Skeleton_LabelInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`读取 ${i?.agent} 额度`)
};

export const quota_stale_token = /** @type {(inputs: Quota_Stale_TokenInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`短期登录凭证已过期，运行一次后恢复`)
};

export const quota_summary_many = /** @type {(inputs: Quota_Summary_ManyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已配置 ${i?.count} 个 Agent`)
};

export const quota_summary_unlimited = /** @type {(inputs: Quota_Summary_UnlimitedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未限制`)
};

export const quota_summary_weekly_short = /** @type {(inputs: Quota_Summary_Weekly_ShortInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`周<${i?.pct}%`)
};

export const quota_tag_below = /** @type {(inputs: Quota_Tag_BelowInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`（低于阈值）`)
};

export const quota_tag_exhausted = /** @type {(inputs: Quota_Tag_ExhaustedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`（已耗尽）`)
};

export const quota_unavailable = /** @type {(inputs: Quota_UnavailableInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`额度暂不可用`)
};

export const rubrics_baseline_always = /** @type {(inputs: Rubrics_Baseline_AlwaysInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`始终生效`)
};

export const rubrics_baseline_title = /** @type {(inputs: Rubrics_Baseline_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`系统底座 · 核心门禁与防误报`)
};

export const rubrics_builtin_decide_premortem_desc = /** @type {(inputs: Rubrics_Builtin_Decide_Premortem_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`代为决策前确认意图，优先最小可逆方案并演练回滚`)
};

export const rubrics_builtin_decide_premortem_title = /** @type {(inputs: Rubrics_Builtin_Decide_Premortem_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`确保决策可回滚`)
};

export const rubrics_builtin_lean_diff_desc = /** @type {(inputs: Rubrics_Builtin_Lean_Diff_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`挑出死代码、多余封装与重复造轮子`)
};

export const rubrics_builtin_lean_diff_title = /** @type {(inputs: Rubrics_Builtin_Lean_Diff_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`减少过度设计`)
};

export const rubrics_builtin_new_comments_desc = /** @type {(inputs: Rubrics_Builtin_New_Comments_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`挑出废话、过时说明与掩盖隐患的新增注释`)
};

export const rubrics_builtin_new_comments_title = /** @type {(inputs: Rubrics_Builtin_New_Comments_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`清理多余注释`)
};

export const rubrics_builtin_plan_sharpen_desc = /** @type {(inputs: Rubrics_Builtin_Plan_Sharpen_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`核对是否范围最小、依据真实代码且有明确验证`)
};

export const rubrics_builtin_plan_sharpen_title = /** @type {(inputs: Rubrics_Builtin_Plan_Sharpen_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`确保方案精简可测`)
};

export const rubrics_created_notice = /** @type {(inputs: Rubrics_Created_NoticeInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已创建准则模板 ${i?.id}`)
};

export const rubrics_empty_custom = /** @type {(inputs: Rubrics_Empty_CustomInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未在 .owlgate/rubrics/ 或 ~/.config/owlgate/rubrics/ 发现自定义准则`)
};

export const rubrics_enforcement_advisory = /** @type {(inputs: Rubrics_Enforcement_AdvisoryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仅提醒`)
};

export const rubrics_enforcement_blocking = /** @type {(inputs: Rubrics_Enforcement_BlockingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`阻断`)
};

export const rubrics_enforcement_label = /** @type {(inputs: Rubrics_Enforcement_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`执法级别`)
};

export const rubrics_enforcement_off = /** @type {(inputs: Rubrics_Enforcement_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已关闭`)
};

export const rubrics_group_custom = /** @type {(inputs: Rubrics_Group_CustomInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自定义 · repo/* · user/*`)
};

export const rubrics_group_oracle = /** @type {(inputs: Rubrics_Group_OracleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Oracle · 方案与决策`)
};

export const rubrics_group_reviewer = /** @type {(inputs: Rubrics_Group_ReviewerInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Reviewer · 审查代码`)
};

export const rubrics_meta_paths = /** @type {(inputs: Rubrics_Meta_PathsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`路径：${i?.paths}`)
};

export const rubrics_meta_paths_nondiff = /** @type {(inputs: Rubrics_Meta_Paths_NondiffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`路径：方案与决策阶段不按路径过滤`)
};

export const rubrics_meta_roles_tokens = /** @type {(inputs: Rubrics_Meta_Roles_TokensInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`角色：${i?.roles} · ${i?.tokens} tok`)
};

export const rubrics_meta_source = /** @type {(inputs: Rubrics_Meta_SourceInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`来源：${i?.path}`)
};

export const rubrics_new_create = /** @type {(inputs: Rubrics_New_CreateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`创建`)
};

export const rubrics_new_placeholder = /** @type {(inputs: Rubrics_New_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`准则名称（如 sql-safety）`)
};

export const rubrics_new_template = /** @type {(inputs: Rubrics_New_TemplateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`+ 新建准则模板`)
};

export const rubrics_open_file = /** @type {(inputs: Rubrics_Open_FileInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`打开文件`)
};

export const rubrics_over_budget = /** @type {(inputs: Rubrics_Over_BudgetInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`启用准则超出单阶段预算（${i?.tokens}/${i?.max} tok）`)
};

export const rubrics_override_indicator = /** @type {(inputs: Rubrics_Override_IndicatorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已覆盖`)
};

export const rubrics_precheck_tag = /** @type {(inputs: Rubrics_Precheck_TagInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`前置扫描`)
};

export const rubrics_remote_create_unsupported = /** @type {(inputs: Rubrics_Remote_Create_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`新建准则模板仅支持在本地主机使用`)
};

export const rubrics_remote_local_only = /** @type {(inputs: Rubrics_Remote_Local_OnlyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仅本地主机可用`)
};

export const rubrics_source_builtin = /** @type {(inputs: Rubrics_Source_BuiltinInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`内置`)
};

export const rubrics_source_global = /** @type {(inputs: Rubrics_Source_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全局`)
};

export const rubrics_source_repo = /** @type {(inputs: Rubrics_Source_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本仓库`)
};

export const rubrics_stage_arbitrate = /** @type {(inputs: Rubrics_Stage_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仲裁`)
};

export const rubrics_stage_decide = /** @type {(inputs: Rubrics_Stage_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`决策`)
};

export const rubrics_stage_plan = /** @type {(inputs: Rubrics_Stage_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案`)
};

export const rubrics_stage_review = /** @type {(inputs: Rubrics_Stage_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`审查`)
};

export const rubrics_summary = /** @type {(inputs: Rubrics_SummaryInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.active} 启用 · ${i?.tokens}/${i?.max} tok`)
};

export const rubrics_summary_empty = /** @type {(inputs: Rubrics_Summary_EmptyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`未启用 · 0/${i?.max} tok`)
};

export const rubrics_title = /** @type {(inputs: Rubrics_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`准则`)
};

export const scope_host = /** @type {(inputs: Scope_HostInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`机器`)
};

export const scope_project = /** @type {(inputs: Scope_ProjectInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`项目`)
};

export const scope_worktree = /** @type {(inputs: Scope_WorktreeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`worktree`)
};

export const settings_add_candidate = /** @type {(inputs: Settings_Add_CandidateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`添加候选`)
};

export const settings_back_timeline = /** @type {(inputs: Settings_Back_TimelineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`← 时间线`)
};

export const settings_badge_desc_emoji = /** @type {(inputs: Settings_Badge_Desc_EmojiInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案中 💡 · 审核中 🔦 · 仲裁中 🧭 · 需人工 ❗（自动显示在工作区标题前，结束自动还原）`)
};

export const settings_badge_desc_minimal = /** @type {(inputs: Settings_Badge_Desc_MinimalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案中 ◇ · 审核中 ◎ · 仲裁中 ◈ · 需人工 ❗（自动显示在工作区标题前，结束自动还原；当前为 CLI 极简符号样式）`)
};

export const settings_badge_desc_text = /** @type {(inputs: Settings_Badge_Desc_TextInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案中 [Plan] · 审核中 [Rev] · 仲裁中 [Arb] · 需人工 [Human]（自动显示在工作区标题前，结束自动还原；当前为 CLI 短文字样式）`)
};

export const settings_badge_info_label = /** @type {(inputs: Settings_Badge_Info_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`工作区状态图标说明`)
};

export const settings_badge_title = /** @type {(inputs: Settings_Badge_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`工作区状态图标`)
};

export const settings_cand_cached_catalog = /** @type {(inputs: Settings_Cand_Cached_CatalogInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已用缓存目录`)
};

export const settings_cand_current_cfg = /** @type {(inputs: Settings_Cand_Current_CfgInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前配置`)
};

export const settings_cand_delete_aria = /** @type {(inputs: Settings_Cand_Delete_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`删除 ${i?.role} 候选 ${i?.index}`)
};

export const settings_cand_delete_tip = /** @type {(inputs: Settings_Cand_Delete_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`删除候选`)
};

export const settings_cand_effort = /** @type {(inputs: Settings_Cand_EffortInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`思考强度`)
};

export const settings_cand_family_aria = /** @type {(inputs: Settings_Cand_Family_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} 跨家族策略`)
};

export const settings_cand_list_aria = /** @type {(inputs: Settings_Cand_List_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} 候选 ${i?.index}`)
};

export const settings_cand_loading_models = /** @type {(inputs: Settings_Cand_Loading_ModelsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取模型中…`)
};

export const settings_cand_model_id_aria = /** @type {(inputs: Settings_Cand_Model_Id_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} 候选 ${i?.index} 模型 ID`)
};

export const settings_cand_model_placeholder = /** @type {(inputs: Settings_Cand_Model_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`输入模型名称（如 gpt-6.2-astra）`)
};

export const settings_cand_move_down_aria = /** @type {(inputs: Settings_Cand_Move_Down_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`下移 ${i?.role} 候选 ${i?.index}`)
};

export const settings_cand_move_down_tip = /** @type {(inputs: Settings_Cand_Move_Down_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`下移一位`)
};

export const settings_cand_move_up_aria = /** @type {(inputs: Settings_Cand_Move_Up_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`上移 ${i?.role} 候选 ${i?.index}`)
};

export const settings_cand_move_up_tip = /** @type {(inputs: Settings_Cand_Move_Up_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`上移一位`)
};

export const settings_cand_no_match = /** @type {(inputs: Settings_Cand_No_MatchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无匹配模型`)
};

export const settings_cand_options_aria = /** @type {(inputs: Settings_Cand_Options_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} 候选 ${i?.index} 可选模型`)
};

export const settings_cand_pick_model = /** @type {(inputs: Settings_Cand_Pick_ModelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`选择模型`)
};

export const settings_cand_picker_close_aria = /** @type {(inputs: Settings_Cand_Picker_Close_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`收起模型选择`)
};

export const settings_cand_primary = /** @type {(inputs: Settings_Cand_PrimaryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`首选`)
};

export const settings_cand_refresh_models_aria = /** @type {(inputs: Settings_Cand_Refresh_Models_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`刷新模型目录`)
};

export const settings_cand_refresh_models_tip = /** @type {(inputs: Settings_Cand_Refresh_Models_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`重新读取模型目录`)
};

export const settings_cand_search_aria = /** @type {(inputs: Settings_Cand_Search_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.role} 候选 ${i?.index} 搜索模型`)
};

export const settings_cand_search_placeholder = /** @type {(inputs: Settings_Cand_Search_PlaceholderInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`搜索所有 Agent 和模型…`)
};

export const settings_cand_subtitle = /** @type {(inputs: Settings_Cand_SubtitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`按顺序选第一个可用的`)
};

export const settings_cand_unavail_catalog = /** @type {(inputs: Settings_Cand_Unavail_CatalogInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`模型目录暂不可用`)
};

export const settings_cand_unavail_host = /** @type {(inputs: Settings_Cand_Unavail_HostInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前主机未安装`)
};

export const settings_cand_unavail_renewal = /** @type {(inputs: Settings_Cand_Unavail_RenewalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`登录凭证需刷新`)
};

export const settings_cand_unavail_signed_out = /** @type {(inputs: Settings_Cand_Unavail_Signed_OutInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未登录`)
};

export const settings_clear_overrides = /** @type {(inputs: Settings_Clear_OverridesInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`清除覆盖`)
};

export const settings_discard_btn = /** @type {(inputs: Settings_Discard_BtnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`放弃修改`)
};

export const settings_discard_prompt = /** @type {(inputs: Settings_Discard_PromptInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前范围有未保存的修改，放弃修改？`)
};

export const settings_editing_repo = /** @type {(inputs: Settings_Editing_RepoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`当前编辑：${i?.name}`)
};

export const settings_global_default = /** @type {(inputs: Settings_Global_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全局默认`)
};

export const settings_inherit_all = /** @type {(inputs: Settings_Inherit_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前仓库全部继承全局默认`)
};

export const settings_inherit_default = /** @type {(inputs: Settings_Inherit_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`继承默认`)
};

export const settings_inherit_global = /** @type {(inputs: Settings_Inherit_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`继承全局`)
};

export const settings_loading_policy = /** @type {(inputs: Settings_Loading_PolicyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`加载策略配置`)
};

export const settings_loading_title = /** @type {(inputs: Settings_Loading_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`加载设置`)
};

export const settings_loop_arb_label = /** @type {(inputs: Settings_Loop_Arb_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`自动仲裁（轮）`)
};

export const settings_loop_desc = /** @type {(inputs: Settings_Loop_DescInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`连续拦截 ${i?.arb} 轮后交 Oracle 仲裁，最多 ${i?.max} 轮；每 ${i?.rotRounds} 轮或 ${i?.rotTokens} Token 轮换会话。`)
};

export const settings_loop_max_label = /** @type {(inputs: Settings_Loop_Max_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`轮数上限（轮）`)
};

export const settings_loop_rot_rounds_label = /** @type {(inputs: Settings_Loop_Rot_Rounds_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`轮换间隔（轮）`)
};

export const settings_loop_rot_tokens_label = /** @type {(inputs: Settings_Loop_Rot_Tokens_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`轮换 Token`)
};

export const settings_loop_summary = /** @type {(inputs: Settings_Loop_SummaryInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.arb} 轮仲裁 · 上限 ${i?.max} 轮`)
};

export const settings_loop_title = /** @type {(inputs: Settings_Loop_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`循环与轮换`)
};

export const settings_no_models_warn = /** @type {(inputs: Settings_No_Models_WarnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未读取到可用模型，详情见「主机与系统」中的排查日志。`)
};

export const settings_oracle_desc = /** @type {(inputs: Settings_Oracle_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案 · 决策 · 仲裁`)
};

export const settings_override_count = /** @type {(inputs: Settings_Override_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`本仓库覆盖 ${i?.count} 项，其余继承全局`)
};

export const settings_override_repo = /** @type {(inputs: Settings_Override_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仓库覆盖`)
};

export const settings_picker_cached_hint = /** @type {(inputs: Settings_Picker_Cached_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已沿用上次缓存的模型；点刷新重试`)
};

export const settings_picker_signed_out = /** @type {(inputs: Settings_Picker_Signed_OutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} 未登录，登录后点刷新即可读取模型`)
};

export const settings_picker_stale_token = /** @type {(inputs: Settings_Picker_Stale_TokenInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.agent} 短期登录凭证已过期，在终端运行一次 ${i?.cmd} 后点刷新即可恢复`)
};

export const settings_picker_unavail_hint = /** @type {(inputs: Settings_Picker_Unavail_HintInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`模型目录暂不可用；点刷新重试`)
};

export const settings_promoted_ok = /** @type {(inputs: Settings_Promoted_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已设为全局默认并清理仓库覆盖`)
};

export const settings_repo_label = /** @type {(inputs: Settings_Repo_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本仓库`)
};

export const settings_repo_named = /** @type {(inputs: Settings_Repo_NamedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`本仓库 ${i?.name}`)
};

export const settings_repo_override_badge = /** @type {(inputs: Settings_Repo_Override_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仓库覆盖 ↺`)
};

export const settings_repo_override_opt = /** @type {(inputs: Settings_Repo_Override_OptInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.name}（有覆盖）`)
};

export const settings_repo_override_reset_dirty_tip = /** @type {(inputs: Settings_Repo_Override_Reset_Dirty_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`请先保存或撤销当前修改`)
};

export const settings_repo_override_reset_tip = /** @type {(inputs: Settings_Repo_Override_Reset_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`恢复继承全局默认`)
};

export const settings_reviewer_desc = /** @type {(inputs: Settings_Reviewer_DescInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`审查代码`)
};

export const settings_scope_label = /** @type {(inputs: Settings_Scope_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`作用于`)
};

export const settings_switch_repo = /** @type {(inputs: Settings_Switch_RepoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`切换到 ${i?.name}`)
};

export const settings_tab_policy = /** @type {(inputs: Settings_Tab_PolicyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`策略`)
};

export const settings_tab_policy_dirty = /** @type {(inputs: Settings_Tab_Policy_DirtyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`策略 •`)
};

export const settings_tab_system = /** @type {(inputs: Settings_Tab_SystemInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`主机与系统`)
};

export const settings_title = /** @type {(inputs: Settings_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`设置`)
};

export const settings_title_dirty = /** @type {(inputs: Settings_Title_DirtyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`设置 •`)
};

export const settings_unset_ok = /** @type {(inputs: Settings_Unset_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已恢复继承全局设置`)
};

export const status_approve = /** @type {(inputs: Status_ApproveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`批准`)
};

export const status_block = /** @type {(inputs: Status_BlockInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`拦截`)
};

export const status_decided = /** @type {(inputs: Status_DecidedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已决策`)
};

export const status_decided_opt = /** @type {(inputs: Status_Decided_OptInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`选 ${i?.option}`)
};

export const status_error = /** @type {(inputs: Status_ErrorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`出错`)
};

export const status_human = /** @type {(inputs: Status_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`需人工`)
};

export const status_idle = /** @type {(inputs: Status_IdleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无记录`)
};

export const status_pass = /** @type {(inputs: Status_PassInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`放行`)
};

export const status_revise = /** @type {(inputs: Status_ReviseInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`打回`)
};

export const status_ruled = /** @type {(inputs: Status_RuledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已裁决`)
};

export const status_running = /** @type {(inputs: Status_RunningInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`进行中`)
};

export const status_skipped = /** @type {(inputs: Status_SkippedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`跳过`)
};

export const status_tampered = /** @type {(inputs: Status_TamperedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`被篡改`)
};

export const statusbar_delegated = /** @type {(inputs: Statusbar_DelegatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · 托管中`)
};

export const statusbar_disconnected = /** @type {(inputs: Statusbar_DisconnectedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · 未连接`)
};

export const statusbar_human_many = /** @type {(inputs: Statusbar_Human_ManyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.count} 需人工`)
};

export const statusbar_human_one = /** @type {(inputs: Statusbar_Human_OneInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · 需人工`)
};

export const statusbar_offline = /** @type {(inputs: Statusbar_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · 已离线`)
};

export const statusbar_paused = /** @type {(inputs: Statusbar_PausedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate · 已暂停`)
};

export const statusbar_resting_pill = /** @type {(inputs: Statusbar_Resting_PillInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` · 托管`)
};

export const statusbar_resting_suffix = /** @type {(inputs: Statusbar_Resting_SuffixInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (` · 休息托管中`)
};

export const statusbar_running_many = /** @type {(inputs: Statusbar_Running_ManyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.count} 运行中${i?.resting}`)
};

export const statusbar_running_more = /** @type {(inputs: Statusbar_Running_MoreInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`· 另有 ${i?.count} 个运行中`)
};

export const statusbar_running_one = /** @type {(inputs: Statusbar_Running_OneInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.stage}${i?.resting}`)
};

export const statusbar_running_primary_plus = /** @type {(inputs: Statusbar_Running_Primary_PlusInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate · ${i?.stage} (+${i?.extra})${i?.resting}`)
};

export const statusbar_stage_arbitrate = /** @type {(inputs: Statusbar_Stage_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仲裁中`)
};

export const statusbar_stage_decide = /** @type {(inputs: Statusbar_Stage_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`决策中`)
};

export const statusbar_stage_plan = /** @type {(inputs: Statusbar_Stage_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案中`)
};

export const statusbar_stage_plan_round = /** @type {(inputs: Statusbar_Stage_Plan_RoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`方案中 R${i?.round}`)
};

export const statusbar_stage_review = /** @type {(inputs: Statusbar_Stage_ReviewInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`审核中 R${i?.round}`)
};

export const statusbar_stage_running = /** @type {(inputs: Statusbar_Stage_RunningInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`进行中`)
};

export const statusbar_tip_active = /** @type {(inputs: Statusbar_Tip_ActiveInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}）：运行中 — 点击切换侧边栏`)
};

export const statusbar_tip_cli_missing = /** @type {(inputs: Statusbar_Tip_Cli_MissingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}）：CLI 未安装 — 点击切换侧边栏`)
};

export const statusbar_tip_default = /** @type {(inputs: Statusbar_Tip_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`OwlGate：点击切换侧边栏`)
};

export const statusbar_tip_delegated = /** @type {(inputs: Statusbar_Tip_DelegatedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}）：休息托管中${i?.rem} — 点击切换侧边栏`)
};

export const statusbar_tip_delegated_rem = /** @type {(inputs: Statusbar_Tip_Delegated_RemInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`（剩 ${i?.rem}）`)
};

export const statusbar_tip_human = /** @type {(inputs: Statusbar_Tip_HumanInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}${i?.resting}）：${i?.count} 个工作区需人工处理 — 点击切换侧边栏`)
};

export const statusbar_tip_offline = /** @type {(inputs: Statusbar_Tip_OfflineInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}）：主机已离线 — 点击切换侧边栏`)
};

export const statusbar_tip_paused = /** @type {(inputs: Statusbar_Tip_PausedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}）：已暂停新的派发 — 点击切换侧边栏`)
};

export const statusbar_tip_running_footer = /** @type {(inputs: Statusbar_Tip_Running_FooterInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`点击切换侧边栏`)
};

export const statusbar_tip_running_head = /** @type {(inputs: Statusbar_Tip_Running_HeadInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}${i?.resting}）：${i?.count} 个门禁正在运行`)
};

export const statusbar_tip_running_inline = /** @type {(inputs: Statusbar_Tip_Running_InlineInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`OwlGate（${i?.host}${i?.resting}）：${i?.count} 个门禁正在运行 — 点击切换侧边栏`)
};

export const step_arbitrate = /** @type {(inputs: Step_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仲裁`)
};

export const step_decide = /** @type {(inputs: Step_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`决策`)
};

export const step_plan = /** @type {(inputs: Step_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案`)
};

export const step_review = /** @type {(inputs: Step_ReviewInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`审查 R${i?.round}`)
};

export const step_running_arbitrate = /** @type {(inputs: Step_Running_ArbitrateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仲裁中`)
};

export const step_running_decide = /** @type {(inputs: Step_Running_DecideInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`决策中`)
};

export const step_running_plan = /** @type {(inputs: Step_Running_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`方案评审中`)
};

export const step_running_review = /** @type {(inputs: Step_Running_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`审查运行中`)
};

export const system_channel_in_process = /** @type {(inputs: System_Channel_In_ProcessInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`进程内调用`)
};

export const system_channel_orca_sub = /** @type {(inputs: System_Channel_Orca_SubInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`orca 子进程`)
};

export const system_channel_spawns = /** @type {(inputs: System_Channel_SpawnsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.kind}（${i?.spawns} 进程/次）`)
};

export const system_check_update = /** @type {(inputs: System_Check_UpdateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`检查更新`)
};

export const system_checking_update = /** @type {(inputs: System_Checking_UpdateInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`检查中…`)
};

export const system_cli_newer_badge = /** @type {(inputs: System_Cli_Newer_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI 较新`)
};

export const system_cli_newer_text = /** @type {(inputs: System_Cli_Newer_TextInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`v${i?.cli}（高于插件 v${i?.plugin}）`)
};

export const system_cli_not_installed = /** @type {(inputs: System_Cli_Not_InstalledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未安装`)
};

export const system_cli_outdated_badge = /** @type {(inputs: System_Cli_Outdated_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`版本过旧`)
};

export const system_cli_path_copied = /** @type {(inputs: System_Cli_Path_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI 路径已复制`)
};

export const system_cli_path_copy_aria = /** @type {(inputs: System_Cli_Path_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制 CLI 路径`)
};

export const system_cli_up_to_date_badge = /** @type {(inputs: System_Cli_Up_To_Date_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`最新`)
};

export const system_conn_channel = /** @type {(inputs: System_Conn_ChannelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`通道`)
};

export const system_conn_host = /** @type {(inputs: System_Conn_HostInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`主机`)
};

export const system_conn_last_contact = /** @type {(inputs: System_Conn_Last_ContactInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`最近通信`)
};

export const system_conn_last_contact_skeleton = /** @type {(inputs: System_Conn_Last_Contact_SkeletonInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取最近通信时间`)
};

export const system_conn_latency = /** @type {(inputs: System_Conn_LatencyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`延时`)
};

export const system_conn_latency_local = /** @type {(inputs: System_Conn_Latency_LocalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本机`)
};

export const system_conn_latency_reading = /** @type {(inputs: System_Conn_Latency_ReadingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取延时`)
};

export const system_conn_latency_stats = /** @type {(inputs: System_Conn_Latency_StatsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`最近 ${i?.last} · 中位 ${i?.med}`)
};

export const system_conn_offline = /** @type {(inputs: System_Conn_OfflineInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已离线`)
};

export const system_conn_ok = /** @type {(inputs: System_Conn_OkInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`正常`)
};

export const system_conn_ping = /** @type {(inputs: System_Conn_PingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`测速`)
};

export const system_conn_ping_failed = /** @type {(inputs: System_Conn_Ping_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`测速失败`)
};

export const system_conn_ping_failed_detail = /** @type {(inputs: System_Conn_Ping_Failed_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`测速失败：${i?.detail}`)
};

export const system_conn_pinging = /** @type {(inputs: System_Conn_PingingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`测速中…`)
};

export const system_conn_stale_last = /** @type {(inputs: System_Conn_Stale_LastInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`未更新 · 最后同步 ${i?.clock}`)
};

export const system_conn_stale_never = /** @type {(inputs: System_Conn_Stale_NeverInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未更新 · 尚未连接成功`)
};

export const system_conn_title = /** @type {(inputs: System_Conn_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`连接`)
};

export const system_diag_clear_aria = /** @type {(inputs: System_Diag_Clear_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`清空日志`)
};

export const system_diag_clear_tip = /** @type {(inputs: System_Diag_Clear_TipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`清空当前主机日志`)
};

export const system_diag_copied = /** @type {(inputs: System_Diag_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`日志已复制到剪贴板`)
};

export const system_diag_desc = /** @type {(inputs: System_Diag_DescInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 条${i?.warns} · 最近在上`)
};

export const system_diag_desc_empty = /** @type {(inputs: System_Diag_Desc_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`暂无记录`)
};

export const system_diag_desc_warns = /** @type {(inputs: System_Diag_Desc_WarnsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (` · ${i?.count} 条警告`)
};

export const system_diag_export_failed = /** @type {(inputs: System_Diag_Export_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`导出日志失败`)
};

export const system_diag_export_failed_detail = /** @type {(inputs: System_Diag_Export_Failed_DetailInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`导出失败：${i?.detail}`)
};

export const system_diag_exported = /** @type {(inputs: System_Diag_ExportedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`日志已导出到 ${i?.path}`)
};

export const system_diag_exported_name = /** @type {(inputs: System_Diag_Exported_NameInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已导出日志（${i?.name}）`)
};

export const system_diag_refresh_aria = /** @type {(inputs: System_Diag_Refresh_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`刷新日志`)
};

export const system_diag_title = /** @type {(inputs: System_Diag_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`排查日志`)
};

export const system_env_desc_counts = /** @type {(inputs: System_Env_Desc_CountsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`策略路径 · ${i?.count} 个模型`)
};

export const system_env_desc_default = /** @type {(inputs: System_Env_Desc_DefaultInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`策略路径与模型目录`)
};

export const system_env_global_copied = /** @type {(inputs: System_Env_Global_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全局策略路径已复制`)
};

export const system_env_global_copy_aria = /** @type {(inputs: System_Env_Global_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制全局策略路径`)
};

export const system_env_global_empty = /** @type {(inputs: System_Env_Global_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未配置（内置默认）`)
};

export const system_env_global_label = /** @type {(inputs: System_Env_Global_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全局策略`)
};

export const system_env_last_fetch = /** @type {(inputs: System_Env_Last_FetchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`上次读取`)
};

export const system_env_model_count = /** @type {(inputs: System_Env_Model_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 个`)
};

export const system_env_model_label = /** @type {(inputs: System_Env_Model_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`模型数量`)
};

export const system_env_repo_copied = /** @type {(inputs: System_Env_Repo_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仓库策略路径已复制`)
};

export const system_env_repo_copy_aria = /** @type {(inputs: System_Env_Repo_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制仓库策略路径`)
};

export const system_env_repo_empty = /** @type {(inputs: System_Env_Repo_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无覆盖`)
};

export const system_env_repo_label = /** @type {(inputs: System_Env_Repo_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`仓库覆盖`)
};

export const system_env_title = /** @type {(inputs: System_Env_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`环境详情`)
};

export const system_env_warnings_count = /** @type {(inputs: System_Env_Warnings_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 条`)
};

export const system_env_warnings_label = /** @type {(inputs: System_Env_Warnings_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`告警`)
};

export const system_follow_workspace = /** @type {(inputs: System_Follow_WorkspaceInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`跟随 Orca 自动切主机`)
};

export const system_footer_cli_missing = /** @type {(inputs: System_Footer_Cli_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`CLI 未装`)
};

export const system_footer_install_tip = /** @type {(inputs: System_Footer_Install_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`安装 CLI v${i?.version}`)
};

export const system_footer_plugin_cli = /** @type {(inputs: System_Footer_Plugin_CliInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`插件 v${i?.plugin} · CLI v${i?.cli}`)
};

export const system_footer_upgrade_tip = /** @type {(inputs: System_Footer_Upgrade_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`升级 CLI 至 v${i?.version}`)
};

export const system_install_cli = /** @type {(inputs: System_Install_CliInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`安装 CLI`)
};

export const system_path_label = /** @type {(inputs: System_Path_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`路径`)
};

export const system_plugin_label = /** @type {(inputs: System_Plugin_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`插件`)
};

export const system_reinstall_cli = /** @type {(inputs: System_Reinstall_CliInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`重装 CLI`)
};

export const system_reinstalling = /** @type {(inputs: System_ReinstallingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`重装中…`)
};

export const system_upgrade_cmd_copied = /** @type {(inputs: System_Upgrade_Cmd_CopiedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`升级命令已复制到剪贴板`)
};

export const system_upgrade_cmd_copy_aria = /** @type {(inputs: System_Upgrade_Cmd_Copy_AriaInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复制升级命令`)
};

export const system_upgrade_to = /** @type {(inputs: System_Upgrade_ToInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`升级至 v${i?.version}`)
};

export const system_version_title = /** @type {(inputs: System_Version_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`版本`)
};

export const timeline_advisories_count = /** @type {(inputs: Timeline_Advisories_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 条建议`)
};

export const timeline_all_pass = /** @type {(inputs: Timeline_All_PassInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全部放行`)
};

export const timeline_brief_open = /** @type {(inputs: Timeline_Brief_OpenInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.step} · ${i?.state} · ${i?.open} 待修`)
};

export const timeline_brief_pass_fixed = /** @type {(inputs: Timeline_Brief_Pass_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`放行 · ${i?.count} 阻断全修`)
};

export const timeline_brief_running = /** @type {(inputs: Timeline_Brief_RunningInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.step} · 进行中`)
};

export const timeline_brief_state = /** @type {(inputs: Timeline_Brief_StateInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.step} · ${i?.state}`)
};

export const timeline_btn_open = /** @type {(inputs: Timeline_Btn_OpenInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`打开终端`)
};

export const timeline_btn_opening = /** @type {(inputs: Timeline_Btn_OpeningInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`正在打开…`)
};

export const timeline_btn_resume = /** @type {(inputs: Timeline_Btn_ResumeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`恢复会话 · 会重启 agent`)
};

export const timeline_btn_resuming = /** @type {(inputs: Timeline_Btn_ResumingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`正在恢复…`)
};

export const timeline_count_blocked = /** @type {(inputs: Timeline_Count_BlockedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 拦截`)
};

export const timeline_count_human = /** @type {(inputs: Timeline_Count_HumanInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 需人工`)
};

export const timeline_count_passed = /** @type {(inputs: Timeline_Count_PassedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 已放行`)
};

export const timeline_count_running = /** @type {(inputs: Timeline_Count_RunningInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 进行中`)
};

export const timeline_diff_branch = /** @type {(inputs: Timeline_Diff_BranchInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`相对主干`)
};

export const timeline_diff_clean = /** @type {(inputs: Timeline_Diff_CleanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`工作区干净`)
};

export const timeline_diff_files = /** @type {(inputs: Timeline_Diff_FilesInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.scope} · ${i?.files} 个文件 ·`)
};

export const timeline_diff_label = /** @type {(inputs: Timeline_Diff_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`改动`)
};

export const timeline_diff_working = /** @type {(inputs: Timeline_Diff_WorkingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未提交`)
};

export const timeline_dispute_prefix = /** @type {(inputs: Timeline_Dispute_PrefixInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`争议：${i?.text}`)
};

export const timeline_empty_hint_plan = /** @type {(inputs: Timeline_Empty_Hint_PlanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`改协议或表结构前，先跑`)
};

export const timeline_empty_preview_human = /** @type {(inputs: Timeline_Empty_Preview_HumanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`下次 push 需人工确认`)
};

export const timeline_empty_preview_label = /** @type {(inputs: Timeline_Empty_Preview_LabelInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`按当前改动预演`)
};

export const timeline_empty_preview_review = /** @type {(inputs: Timeline_Empty_Preview_ReviewInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`下次 push 会触发审查`)
};

export const timeline_empty_preview_skip = /** @type {(inputs: Timeline_Empty_Preview_SkipInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`下次 push 会跳过审查`)
};

export const timeline_empty_title = /** @type {(inputs: Timeline_Empty_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`还没有门禁记录`)
};

export const timeline_finding_advisory = /** @type {(inputs: Timeline_Finding_AdvisoryInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`参考`)
};

export const timeline_finding_overruled = /** @type {(inputs: Timeline_Finding_OverruledInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已驳回`)
};

export const timeline_finding_resolved_round = /** @type {(inputs: Timeline_Finding_Resolved_RoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`R${i?.round} 已修`)
};

export const timeline_finding_upheld = /** @type {(inputs: Timeline_Finding_UpheldInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`维持`)
};

export const timeline_fixed_badge = /** @type {(inputs: Timeline_Fixed_BadgeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已修`)
};

export const timeline_fixed_heading = /** @type {(inputs: Timeline_Fixed_HeadingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`本轮确认修复 ${i?.count} 项`)
};

export const timeline_host_empty = /** @type {(inputs: Timeline_Host_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`该主机暂无门禁记录。`)
};

export const timeline_host_subtitle = /** @type {(inputs: Timeline_Host_SubtitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.projects} 个项目 · ${i?.worktrees} 个 worktree`)
};

export const timeline_inline_advisories = /** @type {(inputs: Timeline_Inline_AdvisoriesInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无阻断 · ${i?.count} 建议`)
};

export const timeline_inline_all_fixed = /** @type {(inputs: Timeline_Inline_All_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 阻断全修`)
};

export const timeline_inline_open = /** @type {(inputs: Timeline_Inline_OpenInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`剩 ${i?.open} 阻断`)
};

export const timeline_inline_open_fixed = /** @type {(inputs: Timeline_Inline_Open_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`剩 ${i?.open} 阻断 · 修 ${i?.resolved}`)
};

export const timeline_list_project_aria = /** @type {(inputs: Timeline_List_Project_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`项目 ${i?.name}`)
};

export const timeline_list_step_aria = /** @type {(inputs: Timeline_List_Step_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`步骤 ${i?.label}`)
};

export const timeline_list_worktree_aria = /** @type {(inputs: Timeline_List_Worktree_AriaInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`工作区 ${i?.name}`)
};

export const timeline_open_file_line_tip = /** @type {(inputs: Timeline_Open_File_Line_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`在编辑器中打开 ${i?.loc}（第 ${i?.line} 行）`)
};

export const timeline_open_file_tip = /** @type {(inputs: Timeline_Open_File_TipInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`在编辑器中打开 ${i?.loc}`)
};

export const timeline_pill_block = /** @type {(inputs: Timeline_Pill_BlockInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.short} 拦截`)
};

export const timeline_pill_block_count = /** @type {(inputs: Timeline_Pill_Block_CountInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.short} 拦 ${i?.count}`)
};

export const timeline_project_empty = /** @type {(inputs: Timeline_Project_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`该项目暂无 worktree 门禁记录。`)
};

export const timeline_project_subtitle = /** @type {(inputs: Timeline_Project_SubtitleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.count} 个 worktree · 今天`)
};

export const timeline_rule_index = /** @type {(inputs: Timeline_Rule_IndexInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`规则 #${i?.index}`)
};

export const timeline_ruling_prefix = /** @type {(inputs: Timeline_Ruling_PrefixInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`裁决：${i?.text}`)
};

export const timeline_sev_blocker = /** @type {(inputs: Timeline_Sev_BlockerInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`高`)
};

export const timeline_sev_major = /** @type {(inputs: Timeline_Sev_MajorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`中`)
};

export const timeline_sev_minor = /** @type {(inputs: Timeline_Sev_MinorInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`低`)
};

export const timeline_skeleton_steps = /** @type {(inputs: Timeline_Skeleton_StepsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`加载流水线步骤`)
};

export const timeline_skeleton_title = /** @type {(inputs: Timeline_Skeleton_TitleInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`加载门禁时间线`)
};

export const timeline_snippet_fixed = /** @type {(inputs: Timeline_Snippet_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`修 ${i?.count}`)
};

export const timeline_snippet_fixed_found = /** @type {(inputs: Timeline_Snippet_Fixed_FoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`修 ${i?.resolved} · 发现 ${i?.raised}`)
};

export const timeline_snippet_found = /** @type {(inputs: Timeline_Snippet_FoundInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`发现 ${i?.count}`)
};

export const timeline_stale_never = /** @type {(inputs: Timeline_Stale_NeverInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`主机离线 · 暂无历史成功记录`)
};

export const timeline_stale_prior = /** @type {(inputs: Timeline_Stale_PriorInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`数据已过期 · 最后成功 ${i?.clock}`)
};

export const timeline_totals_issues = /** @type {(inputs: Timeline_Totals_IssuesInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`问题`)
};

export const timeline_totals_issues_clean = /** @type {(inputs: Timeline_Totals_Issues_CleanInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无阻断`)
};

export const timeline_totals_issues_fixed = /** @type {(inputs: Timeline_Totals_Issues_FixedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`修 ${i?.count}`)
};

export const timeline_totals_issues_left = /** @type {(inputs: Timeline_Totals_Issues_LeftInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`剩 ${i?.count}`)
};

export const timeline_totals_issues_left_sep = /** @type {(inputs: Timeline_Totals_Issues_Left_SepInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`剩 ${i?.count} ·`)
};

export const timeline_totals_issues_tips = /** @type {(inputs: Timeline_Totals_Issues_TipsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`· ${i?.count} 建议`)
};

export const timeline_totals_time = /** @type {(inputs: Timeline_Totals_TimeInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`耗时`)
};

export const timeline_totals_tokens = /** @type {(inputs: Timeline_Totals_TokensInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`消耗`)
};

export const timeline_trigger_prefix = /** @type {(inputs: Timeline_Trigger_PrefixInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`触发：${i?.text}`)
};

export const timeline_ungrouped = /** @type {(inputs: Timeline_UngroupedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未分组`)
};

export const worker_cli_check_failed = /** @type {(inputs: Worker_Cli_Check_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`检查更新失败：${i?.error}`)
};

export const worker_cli_check_missing = /** @type {(inputs: Worker_Cli_Check_MissingInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`插件内置 CLI v${i?.plugin}，当前主机尚未安装 CLI`)
};

export const worker_cli_check_newer = /** @type {(inputs: Worker_Cli_Check_NewerInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`发现新版本 v${i?.latest}（当前插件 v${i?.plugin}），请在 Orca 插件管理中更新插件后同步 CLI`)
};

export const worker_cli_check_sync = /** @type {(inputs: Worker_Cli_Check_SyncInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`发现可同步的内置 CLI v${i?.plugin}（当前 v${i?.current}）`)
};

export const worker_cli_check_up_to_date = /** @type {(inputs: Worker_Cli_Check_Up_To_DateInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`当前已是最新版本（v${i?.version}）`)
};

export const worker_cli_install_failed = /** @type {(inputs: Worker_Cli_Install_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`本机 CLI 安装失败`)
};

export const worker_cli_preserved = /** @type {(inputs: Worker_Cli_PreservedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已保留现有的非插件管理 CLI（${i?.path}），未覆盖`)
};

export const worker_cli_ready = /** @type {(inputs: Worker_Cli_ReadyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`本机 CLI 已就绪（${i?.path}）`)
};

export const worker_codex_trust_disabled = /** @type {(inputs: Worker_Codex_Trust_DisabledInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex 钩子已被手动禁用（未自动启用）：${i?.key}`)
};

export const worker_codex_trust_granted = /** @type {(inputs: Worker_Codex_Trust_GrantedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex 钩子已自动信任${i?.path}`)
};

export const worker_codex_trust_persisted_only = /** @type {(inputs: Worker_Codex_Trust_Persisted_OnlyInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已写入但未确认：${i?.key}`)
};

export const worker_codex_trust_recheck_failed = /** @type {(inputs: Worker_Codex_Trust_Recheck_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`复检未通过`)
};

export const worker_codex_trust_skipped = /** @type {(inputs: Worker_Codex_Trust_SkippedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已跳过 Codex 自动信任（${i?.reason}）；请在 Codex 中运行 /hooks 确认信任`)
};

export const worker_codex_trust_unchanged = /** @type {(inputs: Worker_Codex_Trust_UnchangedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`Codex 钩子已处于信任状态`)
};

export const worker_codex_trust_unconfirmed = /** @type {(inputs: Worker_Codex_Trust_UnconfirmedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`Codex 自动信任未确认（${i?.reason}）；请在 Codex 中运行 /hooks 检查`)
};

export const worker_codex_trust_unknown_reason = /** @type {(inputs: Worker_Codex_Trust_Unknown_ReasonInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`原因未知`)
};

export const worker_codex_trust_unresolved = /** @type {(inputs: Worker_Codex_Trust_UnresolvedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`未确认：${i?.key}`)
};

export const worker_config_empty = /** @type {(inputs: Worker_Config_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`配置更新内容为空。`)
};

export const worker_config_missing_repo = /** @type {(inputs: Worker_Config_Missing_RepoInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`请先选择一个仓库工作区。`)
};

export const worker_config_missing_repo_save = /** @type {(inputs: Worker_Config_Missing_Repo_SaveInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`请先选择一个仓库工作区再保存配置。`)
};

export const worker_config_promote_empty = /** @type {(inputs: Worker_Config_Promote_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未指定要设为全局默认的字段。`)
};

export const worker_config_promote_failed = /** @type {(inputs: Worker_Config_Promote_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`设为全局默认失败`)
};

export const worker_config_save_failed = /** @type {(inputs: Worker_Config_Save_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`保存策略失败`)
};

export const worker_config_saved_global = /** @type {(inputs: Worker_Config_Saved_GlobalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`全局默认策略已保存`)
};

export const worker_config_saved_local = /** @type {(inputs: Worker_Config_Saved_LocalInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`策略配置已保存到 .owlgate/policy.yaml`)
};

export const worker_config_saved_remote = /** @type {(inputs: Worker_Config_Saved_RemoteInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} 策略配置已保存`)
};

export const worker_config_unset_empty = /** @type {(inputs: Worker_Config_Unset_EmptyInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未指定要恢复继承的字段。`)
};

export const worker_config_unset_failed = /** @type {(inputs: Worker_Config_Unset_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`恢复继承失败`)
};

export const worker_decision_accepted = /** @type {(inputs: Worker_Decision_AcceptedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已采纳 ${i?.caseId}`)
};

export const worker_decision_accepted_opt = /** @type {(inputs: Worker_Decision_Accepted_OptInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已采纳 ${i?.caseId}（${i?.optionId}）`)
};

export const worker_decision_already_accepted = /** @type {(inputs: Worker_Decision_Already_AcceptedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`决策 ${i?.caseId} 已采纳，无需重复操作`)
};

export const worker_decision_already_rolled_back = /** @type {(inputs: Worker_Decision_Already_Rolled_BackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`决策 ${i?.caseId} 已回滚，跳过重复执行`)
};

export const worker_decision_manual_fallback = /** @type {(inputs: Worker_Decision_Manual_FallbackInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`需要人工补偿`)
};

export const worker_decision_manual_next = /** @type {(inputs: Worker_Decision_Manual_NextInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`；完成后执行 ${i?.cmd}`)
};

export const worker_decision_manual_rollback = /** @type {(inputs: Worker_Decision_Manual_RollbackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`需人工执行回滚${i?.reason}：${i?.summary}${i?.next}`)
};

export const worker_decision_manual_summary_cmd = /** @type {(inputs: Worker_Decision_Manual_Summary_CmdInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.summary}；命令：${i?.command}`)
};

export const worker_decision_missing_id = /** @type {(inputs: Worker_Decision_Missing_IdInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`缺少决策 caseId。`)
};

export const worker_decision_reason_base_sha_mismatch = /** @type {(inputs: Worker_Decision_Reason_Base_Sha_MismatchInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`记录的 base_sha（${i?.recorded}）与决策前基线（${i?.baseline}）不一致`)
};

export const worker_decision_reason_branch_mismatch = /** @type {(inputs: Worker_Decision_Reason_Branch_MismatchInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`当前分支（${i?.current}）与决策记录的分支（${i?.expected}）不一致`)
};

export const worker_decision_reason_missing_trailer = /** @type {(inputs: Worker_Decision_Reason_Missing_TrailerInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.baseSha7}..HEAD 区间内的 ${i?.count} 个提交均缺少归因标记（OwlGate-Decision: ${i?.caseId}），已拒绝盲目回滚`)
};

export const worker_decision_reason_no_direct_shell = /** @type {(inputs: Worker_Decision_Reason_No_Direct_ShellInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`不会在 Shell 中直接执行模型生成的命令或人工步骤`)
};

export const worker_decision_reason_repo_mismatch = /** @type {(inputs: Worker_Decision_Reason_Repo_MismatchInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`当前仓库（${i?.current}）与决策记录的仓库（${i?.expected}）不一致`)
};

export const worker_decision_reason_revert_conflict = /** @type {(inputs: Worker_Decision_Reason_Revert_ConflictInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`自动回滚归因提交（${i?.commits}）时发生冲突并已中止：${i?.detail}`)
};

export const worker_decision_reason_worktree_unverified = /** @type {(inputs: Worker_Decision_Reason_Worktree_UnverifiedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法校验工作区 ${i?.worktree} 的仓库归属`)
};

export const worker_decision_rolled_back = /** @type {(inputs: Worker_Decision_Rolled_BackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已执行补偿回滚 ${i?.caseId}`)
};

export const worker_decision_rolled_back_commits = /** @type {(inputs: Worker_Decision_Rolled_Back_CommitsInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已执行补偿回滚 ${i?.caseId}（已回滚提交：${i?.commits}）`)
};

export const worker_decision_updated = /** @type {(inputs: Worker_Decision_UpdatedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已更新决策审阅状态`)
};

export const worker_guidance_install_agent = /** @type {(inputs: Worker_Guidance_Install_AgentInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已为 ${i?.agent} 安装自动提醒钩子`)
};

export const worker_guidance_install_all = /** @type {(inputs: Worker_Guidance_Install_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已安装自动提醒钩子`)
};

export const worker_guidance_invalid_action = /** @type {(inputs: Worker_Guidance_Invalid_ActionInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`无效的自动提醒操作`)
};

export const worker_guidance_read_failed = /** @type {(inputs: Worker_Guidance_Read_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取本机自动提醒状态失败`)
};

export const worker_guidance_remote_failed = /** @type {(inputs: Worker_Guidance_Remote_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`远端更新自动提醒失败`)
};

export const worker_guidance_uninstall_agent = /** @type {(inputs: Worker_Guidance_Uninstall_AgentInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已移除 ${i?.agent} 自动提醒钩子`)
};

export const worker_guidance_uninstall_all = /** @type {(inputs: Worker_Guidance_Uninstall_AllInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已移除自动提醒钩子`)
};

export const worker_host_unreachable = /** @type {(inputs: Worker_Host_UnreachableInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法连接主机 ${i?.envName}`)
};

export const worker_lease_no_slug = /** @type {(inputs: Worker_Lease_No_SlugInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`源仓库缺少可验证的 owner/repo 身份，已跳过远端同步（仅当前仓库租约不会按目录名猜测或放大为全局）`)
};

export const worker_lease_remote_ambiguous = /** @type {(inputs: Worker_Lease_Remote_AmbiguousInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`远端主机 ${i?.label} 存在多个匹配仓库 ${i?.slug}，无法唯一识别，已跳过`)
};

export const worker_lease_remote_failed = /** @type {(inputs: Worker_Lease_Remote_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`签发远端托管租约失败`)
};

export const worker_lease_remote_missing_repo = /** @type {(inputs: Worker_Lease_Remote_Missing_RepoInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`远端主机 ${i?.label} 未验证到匹配仓库 ${i?.slug}，已跳过（仅当前仓库租约不会按目录名猜测或放大为全局）`)
};

export const worker_lease_remote_unsupported = /** @type {(inputs: Worker_Lease_Remote_UnsupportedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`远端主机 ${i?.label} CLI 版本${i?.version}不支持带过期时间的托管租约，已跳过；请先升级该主机 CLI。`)
};

export const worker_open_file_failed = /** @type {(inputs: Worker_Open_File_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法打开文件：${i?.detail}`)
};

export const worker_open_file_invalid_path = /** @type {(inputs: Worker_Open_File_Invalid_PathInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`文件路径无效或超出工作区范围`)
};

export const worker_open_file_no_ws = /** @type {(inputs: Worker_Open_File_No_WsInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未找到对应的 Orca 工作区，请先在左侧打开该工作区`)
};

export const worker_open_file_unsupported = /** @type {(inputs: Worker_Open_File_UnsupportedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`当前 Orca 环境不支持在编辑器中打开文件`)
};

export const worker_pause_off = /** @type {(inputs: Worker_Pause_OffInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已恢复审查与 Oracle 派发`)
};

export const worker_pause_on = /** @type {(inputs: Worker_Pause_OnInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已暂停新的审查与 Oracle 派发`)
};

export const worker_quotas_read_failed = /** @type {(inputs: Worker_Quotas_Read_FailedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`读取本机配额失败`)
};

export const worker_remote_cli_install_failed = /** @type {(inputs: Worker_Remote_Cli_Install_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} 安装失败：${i?.detail}`)
};

export const worker_remote_cli_install_timeout = /** @type {(inputs: Worker_Remote_Cli_Install_TimeoutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} 安装超时，请检查配对主机连通性与 Node >= 24。`)
};

export const worker_remote_cli_installer_timeout = /** @type {(inputs: Worker_Remote_Cli_Installer_TimeoutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} 安装器启动超时，请检查配对主机 Node >= 24。`)
};

export const worker_remote_cli_no_handle = /** @type {(inputs: Worker_Remote_Cli_No_HandleInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`主机 ${i?.envName} 未返回终端句柄。`)
};

export const worker_remote_cli_no_workspace = /** @type {(inputs: Worker_Remote_Cli_No_WorkspaceInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`主机 ${i?.envName} 上未找到可用工作区。`)
};

export const worker_remote_cli_open_term_failed = /** @type {(inputs: Worker_Remote_Cli_Open_Term_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法在 ${i?.envName} 打开终端：${i?.detail}`)
};

export const worker_remote_cli_synced = /** @type {(inputs: Worker_Remote_Cli_SyncedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} CLI 已同步为插件内置版本 v${i?.version}。`)
};

export const worker_remote_cli_synced_preserved = /** @type {(inputs: Worker_Remote_Cli_Synced_PreservedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} CLI 已同步为插件内置版本 v${i?.version}（已保留现有的非插件管理 shim）。`)
};

export const worker_remote_cli_transfer_failed = /** @type {(inputs: Worker_Remote_Cli_Transfer_FailedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`向 ${i?.envName} 传输安装包失败（第 ${i?.chunk}/${i?.total} 段）：${i?.detail}`)
};

export const worker_remote_cli_transfer_timeout = /** @type {(inputs: Worker_Remote_Cli_Transfer_TimeoutInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`${i?.envName} 安装包传输超时（第 ${i?.chunk}/${i?.total} 段），请检查配对主机连通性。`)
};

export const worker_remote_guidance_outdated = /** @type {(inputs: Worker_Remote_Guidance_OutdatedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`远端 ${i?.envName} CLI 版本过旧，请先在下方升级 CLI 后使用 Agent 自动提醒。`)
};

export const worker_remote_jump_fallback = /** @type {(inputs: Worker_Remote_Jump_FallbackInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`远端主机 ${i?.envName} 未找到对应活跃终端，请在 Orca 左侧点击打开对应远端项目。`)
};

export const worker_remote_jump_fallback_err = /** @type {(inputs: Worker_Remote_Jump_Fallback_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`远端主机 ${i?.envName} 无法自动聚焦会话（${i?.detail}），请在 Orca 左侧打开对应远端项目。`)
};

export const worker_remote_jump_focused = /** @type {(inputs: Worker_Remote_Jump_FocusedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已切换到 ${i?.envName} 对应工作区。`)
};

export const worker_remote_jump_focused_resume_err = /** @type {(inputs: Worker_Remote_Jump_Focused_Resume_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已切换到 ${i?.envName} 对应工作区（未能直接恢复会话：${i?.detail}）。`)
};

export const worker_remote_jump_running_focused = /** @type {(inputs: Worker_Remote_Jump_Running_FocusedInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`会话运行中，已切换到 ${i?.envName} 对应工作区。`)
};

export const worker_script_missing = /** @type {(inputs: Worker_Script_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未配置自定义脚本路径。`)
};

export const worker_session_missing = /** @type {(inputs: Worker_Session_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`会话已不在 Orca 历史中`)
};

export const worker_session_open_err = /** @type {(inputs: Worker_Session_Open_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法聚焦运行中的终端：${i?.detail}`)
};

export const worker_session_remote_err = /** @type {(inputs: Worker_Session_Remote_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法打开远端工作区：${i?.detail}`)
};

export const worker_session_remote_focused = /** @type {(inputs: Worker_Session_Remote_FocusedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`已切换到远端工作区`)
};

export const worker_session_remote_focused_resume_err = /** @type {(inputs: Worker_Session_Remote_Focused_Resume_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`已切换到远端工作区（未能直接恢复会话：${i?.detail}）`)
};

export const worker_session_remote_missing = /** @type {(inputs: Worker_Session_Remote_MissingInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`未找到对应的远端工作区，请先在 Orca 左侧打开对应远端项目`)
};

export const worker_session_resume_err = /** @type {(inputs: Worker_Session_Resume_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法恢复会话：${i?.detail}`)
};

export const worker_session_running_focused = /** @type {(inputs: Worker_Session_Running_FocusedInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`会话运行中，已切换到对应工作区`)
};

export const worker_session_running_unreachable = /** @type {(inputs: Worker_Session_Running_UnreachableInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`会话运行中，但未找到可聚焦的终端或工作区`)
};

export const worker_session_ws_err = /** @type {(inputs: Worker_Session_Ws_ErrInputs) => LocalizedString} */ (i) => {
	return /** @type {LocalizedString} */ (`无法打开运行中的工作区：${i?.detail}`)
};

export const worker_target_conflict = /** @type {(inputs: Worker_Target_ConflictInputs) => LocalizedString} */ () => {
	return /** @type {LocalizedString} */ (`策略目标文件已变更，已重新读取当前有效策略`)
};