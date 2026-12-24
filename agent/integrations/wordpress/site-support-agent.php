<?php
/**
 * Plugin Name: Site Support Agent
 * Description: Adds the customer support chat to every public page. The address is under Settings > General.
 * Version: 0.2.0
 * Requires PHP: 7.4
 */
defined( 'ABSPATH' ) || exit;

// Filled in when the plugin is downloaded from the agent's setup page, so that nothing has to be typed.
const SITE_SUPPORT_AGENT_DEFAULT = '';

add_action( 'admin_init', function () {
	register_setting( 'general', 'site_support_agent_url', array(
		'type'              => 'string',
		'default'           => SITE_SUPPORT_AGENT_DEFAULT,
		'sanitize_callback' => function ( $value ) {
			return untrailingslashit( esc_url_raw( trim( (string) $value ), array( 'http', 'https' ) ) );
		},
	) );
	add_settings_field( 'site_support_agent_url', 'Support agent address', function () {
		printf(
			'<input type="url" class="regular-text" id="site_support_agent_url" name="site_support_agent_url" value="%s" placeholder="https://agent.example.com"><p class="description">Leave empty to hide the chat.</p>',
			esc_attr( get_option( 'site_support_agent_url', SITE_SUPPORT_AGENT_DEFAULT ) )
		);
	}, 'general', 'default', array( 'label_for' => 'site_support_agent_url' ) );
} );

add_action( 'wp_enqueue_scripts', function () {
	$url = get_option( 'site_support_agent_url', SITE_SUPPORT_AGENT_DEFAULT );
	if ( $url ) {
		wp_enqueue_script( 'site-support-agent', $url . '/widget.js', array(), null, array( 'strategy' => 'defer', 'in_footer' => true ) );
	}
} );
